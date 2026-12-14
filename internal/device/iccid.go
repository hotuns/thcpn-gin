package device

import "thcpn-gin/internal/deviceclassification"

func NormalizeICCID(value string) (string, error) {
	return deviceclassification.NormalizeICCID(value)
}
