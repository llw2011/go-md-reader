package main

import (
	"net/url"
	"testing"
)

func TestLaunchOptionsQuery(t *testing.T) {
	empty := launchOptions{}
	if got := empty.query(); got != "" {
		t.Fatalf("expected empty query, got %q", got)
	}

	opts := launchOptions{edit: true, newTab: true, gotoPos: "12:3", find: "hello world", zoom: "1.2"}
	got := opts.query()
	if got == "" || got[0] != '?' {
		t.Fatalf("expected query string, got %q", got)
	}
	vals, err := url.ParseQuery(got[1:])
	if err != nil {
		t.Fatalf("invalid query: %v", err)
	}
	want := map[string]string{"edit": "1", "new": "1", "goto": "12:3", "find": "hello world", "zoom": "1.2"}
	for k, v := range want {
		if vals.Get(k) != v {
			t.Fatalf("query %s = %q, want %q", k, vals.Get(k), v)
		}
	}

	partial := launchOptions{find: "x"}
	pv, _ := url.ParseQuery(partial.query()[1:])
	if pv.Get("find") != "x" || pv.Has("edit") || pv.Has("new") || pv.Has("goto") || pv.Has("zoom") {
		t.Fatalf("unexpected partial query: %v", pv)
	}
}
