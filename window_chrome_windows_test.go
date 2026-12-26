package main

import "testing"

func TestClampMaximizedRect(t *testing.T) {
	mon := winRect{Left: 0, Top: 0, Right: 1920, Bottom: 1080}
	work := winRect{Left: 0, Top: 0, Right: 1920, Bottom: 1032}

	got := clampMaximizedRect(work, mon)
	if got != work {
		t.Fatalf("clampMaximizedRect normal = %+v, want %+v", got, work)
	}

	autoHide := clampMaximizedRect(mon, mon)
	if autoHide.Bottom != mon.Bottom-1 {
		t.Fatalf("clampMaximizedRect auto-hide bottom = %d, want %d", autoHide.Bottom, mon.Bottom-1)
	}
}

func TestIsValidResizeHitTest(t *testing.T) {
	for dir := winHtLeft; dir <= winHtBottomRight; dir++ {
		if !isValidResizeHitTest(dir) {
			t.Fatalf("expected dir %d to be valid", dir)
		}
	}
	for _, invalid := range []int{0, 1, 2, 9, 18, -1} {
		if isValidResizeHitTest(invalid) {
			t.Fatalf("expected dir %d to be invalid", invalid)
		}
	}
}

func TestThemeBackgroundRGB(t *testing.T) {
	cases := []struct {
		theme      string
		systemDark bool
		r, g, b    uint8
	}{
		{"light", false, 0xff, 0xff, 0xff},
		{"sepia", true, 0xfb, 0xf7, 0xee},
		{"forest", false, 0xf2, 0xf8, 0xf4},
		{"dark", false, 0x11, 0x12, 0x14},
		{"nord", false, 0x24, 0x29, 0x33},
		{"system", true, 0x11, 0x12, 0x14},
		{"system", false, 0xff, 0xff, 0xff},
		{"unknown-injected", true, 0xff, 0xff, 0xff},
	}
	for _, tc := range cases {
		r, g, b := themeBackgroundRGB(tc.theme, tc.systemDark)
		if r != tc.r || g != tc.g || b != tc.b {
			t.Errorf("themeBackgroundRGB(%q, %v) = (%x,%x,%x), want (%x,%x,%x)", tc.theme, tc.systemDark, r, g, b, tc.r, tc.g, tc.b)
		}
	}
}
