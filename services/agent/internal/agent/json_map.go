package agent

import (
	"bytes"
	"encoding/json"
	"fmt"
)

// stringMap is a map[string]string that also accepts JSON `[]` and `null`.
// PHP's json_encode() serialises an empty associative array as `[]`, which the
// standard decoder rejects for map types ("cannot unmarshal array into ... map[string]string").
type stringMap map[string]string

func (m *stringMap) UnmarshalJSON(data []byte) error {
	trimmed := bytes.TrimSpace(data)
	if bytes.Equal(trimmed, []byte("null")) {
		*m = nil
		return nil
	}
	if len(trimmed) > 0 && trimmed[0] == '[' {
		var list []json.RawMessage
		if err := json.Unmarshal(trimmed, &list); err != nil {
			return err
		}
		if len(list) != 0 {
			return fmt.Errorf("expected object or empty array for string map, got array with %d element(s)", len(list))
		}
		*m = stringMap{}
		return nil
	}
	var out map[string]string
	if err := json.Unmarshal(trimmed, &out); err != nil {
		return err
	}
	*m = out
	return nil
}
