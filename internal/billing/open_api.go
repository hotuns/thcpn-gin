package billing

import (
	"context"
	"time"

	"github.com/google/uuid"
	"thcpn-gin/internal/systemsettings"
)

// OpenAPIAccess is the workspace authorization, separate from each key's lifetime.
type OpenAPIAccess struct {
	Status    string     `json:"status"`
	APIRead   bool       `json:"api_read"`
	PerMinute int        `json:"api_per_minute"`
	MaxKeys   int        `json:"api_keys"`
	ExpiresAt *time.Time `json:"expires_at,omitempty"`
}

func (s *Service) OpenAPIAccess(ctx context.Context, id uuid.UUID) (OpenAPIAccess, error) {
	var access OpenAPIAccess
	_, err := s.effective(ctx, id, &access)
	return access, err
}

func resolveOpenAPI(ctx context.Context, rights, grants Rights, now time.Time, paidEnd, giftEnd, grantEnd, previousEnd *time.Time) OpenAPIAccess {
	a := OpenAPIAccess{Status: "not_enabled", APIRead: rights["api_read"] == 1, PerMinute: rights["api_per_minute"], MaxKeys: rights["api_keys"]}
	if _, granted := grants["api_read"]; granted {
		a.ExpiresAt = grantEnd
		if a.APIRead {
			a.Status = "active"
		} else {
			a.Status = "disabled"
		}
		return a
	}
	planEnd := paidEnd
	if giftEnd != nil && (planEnd == nil || giftEnd.After(*planEnd)) {
		planEnd = giftEnd
	}
	if a.APIRead {
		a.Status = "active"
		if planEnd != nil && planEnd.After(now) && systemsettings.Int(ctx, "base_api_read", 0) != 1 {
			a.ExpiresAt = planEnd
		}
		return a
	}
	if planEnd != nil && !planEnd.After(now) && systemsettings.Int(ctx, "pro_api_read", 0) == 1 && (previousEnd == nil || planEnd.After(*previousEnd)) {
		previousEnd = planEnd
	}
	if previousEnd != nil {
		a.Status, a.ExpiresAt = "expired", previousEnd
	}
	return a
}
