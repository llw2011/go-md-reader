package main

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"syscall"
	"time"
	"unsafe"

	"go-md-reader/paths"
	"golang.org/x/sys/windows"
)

// GMR_INSTANCE_TAG lets developers run isolated instances side by side for testing
// without touching a running installed app; unset in normal launches.
func singleInstanceMutexName() string {
	if tag := strings.TrimSpace(os.Getenv("GMR_INSTANCE_TAG")); tag != "" {
		return `Local\GoMarkdownReader_SingleInstance_v1_` + tag
	}
	return `Local\GoMarkdownReader_SingleInstance_v1`
}

// singleInstanceReadyEvent is signaled by the primary instance once instance.json is written,
// letting secondary launches wake the primary without polling the record file.
var singleInstanceReadyEvent = `Local\GoMarkdownReader_Ready_v1`

type instanceRecord struct {
	PID   int    `json:"pid"`
	Port  int    `json:"port"`
	Nonce string `json:"nonce"`
}

func instanceRecordPath() string {
	return filepath.Join(paths.DataDir(), "instance.json")
}

var (
	kernel32DLL               = windows.NewLazySystemDLL("kernel32.dll")
	user32DLL                 = windows.NewLazySystemDLL("user32.dll")
	procCreateMutexW          = kernel32DLL.NewProc("CreateMutexW")
	procCreateEventW          = kernel32DLL.NewProc("CreateEventW")
	procAllowSetForegroundWin = user32DLL.NewProc("AllowSetForegroundWindow")
)

var readyEventHandle windows.Handle

// signalInstanceReady creates and sets the per-session ready event. The handle is kept open
// until shutdown so late secondary launches can still observe the signaled state.
func signalInstanceReady() {
	namePtr, err := syscall.UTF16PtrFromString(singleInstanceReadyEvent)
	if err != nil {
		return
	}
	h, _, _ := procCreateEventW.Call(0, 1, 0, uintptr(unsafe.Pointer(namePtr)))
	if h == 0 {
		return
	}
	readyEventHandle = windows.Handle(h)
	_ = windows.SetEvent(readyEventHandle)
}

func releaseInstanceReady() {
	if readyEventHandle != 0 {
		_ = windows.CloseHandle(readyEventHandle)
		readyEventHandle = 0
	}
}

// waitForInstanceReady blocks on the ready event instead of polling instance.json.
// Returns true when a primary signaled readiness within timeout.
func waitForInstanceReady(timeout time.Duration) bool {
	namePtr, err := syscall.UTF16PtrFromString(singleInstanceReadyEvent)
	if err != nil {
		return false
	}
	h, _, _ := procCreateEventW.Call(0, 1, 0, uintptr(unsafe.Pointer(namePtr)))
	if h == 0 {
		return false
	}
	defer windows.CloseHandle(windows.Handle(h))
	waitMs := uint32(timeout / time.Millisecond)
	if waitMs == 0 {
		waitMs = 1
	}
	ev, _ := windows.WaitForSingleObject(windows.Handle(h), waitMs)
	return ev == windows.WAIT_OBJECT_0
}

// acquireSingleInstanceMutex attempts to claim the per-session primary instance mutex.
// Returns (handle, true) if this process is the primary instance, or (handle, false) if
// another primary instance already holds it.
func acquireSingleInstanceMutex() (windows.Handle, bool) {
	return acquireNamedMutex(singleInstanceMutexName())
}

func acquireNamedMutex(name string) (windows.Handle, bool) {
	namePtr, err := syscall.UTF16PtrFromString(name)
	if err != nil {
		return 0, true
	}
	// Call CreateMutexW directly so we inspect GetLastError() even when handle != 0;
	// golang.org/x/sys/windows.CreateMutex discards ERROR_ALREADY_EXISTS on non-zero handles.
	r0, _, lastErr := procCreateMutexW.Call(0, 0, uintptr(unsafe.Pointer(namePtr)))
	h := windows.Handle(r0)
	if h == 0 {
		return 0, true
	}
	if errors.Is(lastErr, windows.ERROR_ALREADY_EXISTS) {
		return h, false
	}
	return h, true
}

func writeInstanceRecord(port int, nonce string) {
	p := instanceRecordPath()
	_ = os.MkdirAll(filepath.Dir(p), 0755)
	rec := instanceRecord{
		PID:   os.Getpid(),
		Port:  port,
		Nonce: nonce,
	}
	data, err := json.Marshal(rec)
	if err != nil {
		return
	}
	tmp := p + ".tmp"
	if err := os.WriteFile(tmp, data, 0600); err == nil {
		_ = os.Rename(tmp, p)
	}
}

func removeInstanceRecord(pid int) {
	p := instanceRecordPath()
	data, err := os.ReadFile(p)
	if err != nil {
		return
	}
	var rec instanceRecord
	if err := json.Unmarshal(data, &rec); err == nil && rec.PID == pid {
		_ = os.Remove(p)
	}
}

func postActivateRequest(rec instanceRecord, payloadBytes []byte) bool {
	client := &http.Client{Timeout: 800 * time.Millisecond}
	url := fmt.Sprintf("http://127.0.0.1:%d/%s/activate", rec.Port, rec.Nonce)
	req, reqErr := http.NewRequest(http.MethodPost, url, bytes.NewReader(payloadBytes))
	if reqErr != nil {
		return false
	}
	req.Header.Set("Content-Type", "application/json")
	resp, doErr := client.Do(req)
	if doErr != nil {
		return false
	}
	_ = resp.Body.Close()
	return resp.StatusCode == http.StatusOK
}

func activateExistingInstance(docPath string, timeout time.Duration) bool {
	signaled := waitForInstanceReady(timeout)
	payloadBytes, _ := json.Marshal(map[string]string{"path": docPath})
	p := instanceRecordPath()

	// A ready primary has already written instance.json. Older primaries that never signal
	// the event are covered by one bounded retry after the wait times out.
	attempts := 1
	if !signaled {
		attempts = 2
	}
	for attempt := 0; attempt < attempts; attempt++ {
		data, err := os.ReadFile(p)
		if err == nil {
			var rec instanceRecord
			if json.Unmarshal(data, &rec) == nil && rec.PID != os.Getpid() && rec.Port > 0 && rec.Nonce != "" && isPIDAlive(rec.PID) {
				// Transfer Windows foreground lock privilege from this newly launched
				// Explorer/desktop process to the existing primary window process.
				if ok, _, _ := procAllowSetForegroundWin.Call(uintptr(rec.PID)); ok == 0 {
					const asfwAny = ^uintptr(0)
					_, _, _ = procAllowSetForegroundWin.Call(asfwAny)
				}
				if postActivateRequest(rec, payloadBytes) {
					return true
				}
			}
		}
		if attempt+1 < attempts {
			time.Sleep(120 * time.Millisecond)
		}
	}
	return false
}

func isPIDAlive(pid int) bool {
	if pid <= 0 {
		return false
	}
	h, err := windows.OpenProcess(windows.PROCESS_QUERY_LIMITED_INFORMATION, false, uint32(pid))
	if err != nil {
		return false
	}
	defer windows.CloseHandle(h)
	var code uint32
	if err := windows.GetExitCodeProcess(h, &code); err != nil {
		return false
	}
	return code == 259 // STILL_ACTIVE
}
