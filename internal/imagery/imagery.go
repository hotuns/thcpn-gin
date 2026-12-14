// Package imagery matches a plan's input slots to actual camera streams.
// A match says nothing about permission, billing or the quality of a frame.
package imagery

import (
	"encoding/json"
	"github.com/google/uuid"
)

type Source struct {
	ID         uuid.UUID
	Type       string
	LegacyNDVI bool
}

type Slot struct {
	Code string `json:"code"`
	Type string `json:"image_type"`
}

type Requirement struct {
	Code  string
	Slots []Slot
}

func Valid(t string) bool {
	switch t {
	case "rgb", "red", "nir", "thermal", "other", "unknown":
		return true
	}
	return false
}

// Already published plan versions have immutable manifests without image_type.
// Resolve these in memory, never rewrite the stored version or existing tasks.
func Requirements(code string, raw json.RawMessage) Requirement {
	var manifest struct {
		Inputs []Slot `json:"inputs"`
	}
	if json.Unmarshal(raw, &manifest) != nil {
		return Requirement{Code: code}
	}
	for i, s := range manifest.Inputs {
		if s.Type != "" {
			continue
		}
		switch code {
		case "ndvi":
			if s.Code == "red" || s.Code == "nir" {
				manifest.Inputs[i].Type = s.Code
			}
		case "vegetation_cover", "gcc", "snow_cover", "vegetation_color":
			manifest.Inputs[i].Type = "rgb"
		}
	}
	for _, s := range manifest.Inputs {
		if s.Type != "" {
			return Requirement{code, manifest.Inputs}
		}
	}
	return Requirement{Code: code}
}

func (r Requirement) Accepts(slot string, s Source) bool {
	for _, input := range r.Slots {
		if slot != input.Code {
			continue
		}
		if input.Type == "unknown" || !Valid(input.Type) {
			return false
		}
		return s.Type == input.Type || (r.Code == "ndvi" && s.LegacyNDVI && s.Type == "unknown" && (input.Type == "red" || input.Type == "nir"))
	}
	return false
}

type Option struct {
	PlanID   uuid.UUID              `json:"plan_id"`
	Code     string                 `json:"processor_code"`
	Name     string                 `json:"name"`
	DeviceID uuid.UUID              `json:"device_id"`
	Streams  map[string][]uuid.UUID `json:"streams"`
	Complete bool                   `json:"complete"`
}

// Keep partial matches for site plans, which can combine different devices.
// Each camera can fill at most one slot even in legacy mode.
func (r Requirement) Match(deviceID uuid.UUID, name string, sources []Source) Option {
	opt := Option{Code: r.Code, Name: name, DeviceID: deviceID, Streams: map[string][]uuid.UUID{}}
	for _, slot := range r.Slots {
		for _, s := range sources {
			if r.Accepts(slot.Code, s) {
				opt.Streams[slot.Code] = append(opt.Streams[slot.Code], s.ID)
			}
		}
	}
	owners := map[uuid.UUID]string{}
	var assign func(string, map[uuid.UUID]bool) bool
	assign = func(slot string, seen map[uuid.UUID]bool) bool {
		for _, id := range opt.Streams[slot] {
			if seen[id] {
				continue
			}
			seen[id] = true
			if prev, ok := owners[id]; !ok || assign(prev, seen) {
				owners[id] = slot
				return true
			}
		}
		return false
	}
	for _, slot := range r.Slots {
		if !assign(slot.Code, map[uuid.UUID]bool{}) {
			return opt
		}
	}
	opt.Complete = len(r.Slots) > 0
	return opt
}
