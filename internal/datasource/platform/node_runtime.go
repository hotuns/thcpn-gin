package platform

import (
	"github.com/google/uuid"
	"time"
)

// NodeRuntime is independent of sensor metric mappings: diagnostics belong to
// the node itself, and a changed sensor configuration must not hide them.
type NodeRuntime struct {
	SDCardRate       *float64             `json:"sd_card_rate,omitempty"`
	HistoryStreamIDs map[string]uuid.UUID `json:"history_stream_ids,omitempty"`
	SampleTimes      map[string]time.Time `json:"sample_times,omitempty"`
	Key              string               `json:"key"`
	SampledAt        *time.Time           `json:"sampled_at,omitempty"`
	Battery          *float64             `json:"battery,omitempty"`
	RSSI             *float64             `json:"rssi,omitempty"`
	SNR              *float64             `json:"snr,omitempty"`
	Error            string               `json:"error,omitempty"`
}
