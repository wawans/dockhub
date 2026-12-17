package hub

import (
	"testing"
	"time"
)

func TestCommandTimeout(t *testing.T) {
	t.Parallel()

	cases := []struct {
		name      string
		requested int
		want      time.Duration
	}{
		{name: "unset uses default", requested: 0, want: defaultCommandTimeout},
		{name: "negative uses default", requested: -5, want: defaultCommandTimeout},
		{name: "short request honoured", requested: 45, want: 45 * time.Second},
		{name: "300s honoured", requested: 300, want: 300 * time.Second},
		// Regression: git_build_image requests 540s; previously anything above 300s fell back to 15s.
		{name: "git build 540s honoured", requested: 540, want: 540 * time.Second},
		{name: "scheduled task 605s honoured", requested: 605, want: 605 * time.Second},
		{name: "above cap is clamped, not discarded", requested: 7200, want: maxCommandTimeout},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()
			if got := commandTimeout(tc.requested); got != tc.want {
				t.Fatalf("commandTimeout(%d) = %s, want %s", tc.requested, got, tc.want)
			}
		})
	}
}
