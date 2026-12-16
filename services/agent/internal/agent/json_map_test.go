package agent

import (
	"encoding/json"
	"testing"
)

func TestStringMapUnmarshal(t *testing.T) {
	t.Parallel()

	type payload struct {
		BuildSecrets stringMap `json:"build_secrets"`
	}

	cases := []struct {
		name    string
		input   string
		wantLen int
		wantNil bool
		wantErr bool
	}{
		{name: "object", input: `{"build_secrets":{"NODE_ENV":"production","PORT":"8080"}}`, wantLen: 2},
		{name: "empty object", input: `{"build_secrets":{}}`, wantLen: 0},
		// Regression: PHP encodes an empty associative array as [] which broke git_build_image.
		{name: "php empty array", input: `{"build_secrets":[]}`, wantLen: 0},
		{name: "null", input: `{"build_secrets":null}`, wantNil: true},
		{name: "missing", input: `{}`, wantNil: true},
		{name: "non-empty array rejected", input: `{"build_secrets":["a"]}`, wantErr: true},
		{name: "wrong value type rejected", input: `{"build_secrets":{"A":1}}`, wantErr: true},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()
			var p payload
			err := json.Unmarshal([]byte(tc.input), &p)
			if tc.wantErr {
				if err == nil {
					t.Fatalf("expected error for %s", tc.input)
				}
				return
			}
			if err != nil {
				t.Fatalf("unexpected error: %v", err)
			}
			if tc.wantNil && p.BuildSecrets != nil {
				t.Fatalf("expected nil map, got %#v", p.BuildSecrets)
			}
			if !tc.wantNil && len(p.BuildSecrets) != tc.wantLen {
				t.Fatalf("expected %d entries, got %#v", tc.wantLen, p.BuildSecrets)
			}
		})
	}
}
