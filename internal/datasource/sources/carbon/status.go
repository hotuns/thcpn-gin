package carbon

import (
	"context"
	"github.com/google/uuid"
	"thcpn-gin/internal/datasource/platform"
	"time"
)

func (s *Service) ReadOperationalStatus(ctx context.Context, id uuid.UUID, _ *time.Time) (platform.OperationalStatus, error) {
	info, err := s.CarbonOverview(ctx, id)
	if err != nil {
		return platform.OperationalStatus{}, err
	}
	result := platform.OperationalStatus{Connection: "unknown", SampledAt: info.LatestSampleAt}
	if info.Runtime != nil {
		result.Battery = platform.StatusNumber(info.Runtime.Battery)
		result.Signal = platform.StatusNumber(info.Runtime.Signal)
	}
	return result, nil
}
