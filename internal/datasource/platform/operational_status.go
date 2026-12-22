package platform

import (
	"context"
	"github.com/google/uuid"
	"math"
	"strconv"
	"strings"
	"time"
)

// OperationalStatus is the public allowlist. Do not expose the native record,
// client identity, secrets, modem identifiers or source table names.
type OperationalStatus struct {
	Connection     string     `json:"connection"`
	CheckedAt      *time.Time `json:"checked_at,omitempty"`
	LastReceivedAt *time.Time `json:"last_received_at,omitempty"`
	SampledAt      *time.Time `json:"sampled_at,omitempty"`
	Battery        *float64   `json:"battery,omitempty"`
	Signal         *float64   `json:"signal,omitempty"`
	CSQ            *float64   `json:"csq,omitempty"`
	RSSI           *float64   `json:"rssi,omitempty"`
	SNR            *float64   `json:"snr,omitempty"`
	SDCardRate     *float64   `json:"sd_card_rate,omitempty"`
}
type StatusReader interface {
	ReadOperationalStatus(context.Context, uuid.UUID, *time.Time) (OperationalStatus, error)
}

func StatusNumber(raw string) *float64 {
	v, err := strconv.ParseFloat(strings.TrimSpace(raw), 64)
	if err != nil || math.IsNaN(v) || math.IsInf(v, 0) {
		return nil
	}
	return &v
}
