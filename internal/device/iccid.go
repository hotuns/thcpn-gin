package device

import (
	"strings"
	"thcpn-gin/internal/apperr"
)

func NormalizeICCID(value string) (string, error) {
	value = strings.ToUpper(strings.TrimSpace(value))
	if value == "" {
		return "", nil
	}
	if len(value) != 19 && len(value) != 20 {
		return "", apperr.New(apperr.KindInvalidArgument, "ICCID 应为 19 或 20 位数字或字母 A–F")
	}
	for _, char := range value {
		if (char < '0' || char > '9') && (char < 'A' || char > 'F') {
			return "", apperr.New(apperr.KindInvalidArgument, "ICCID 应为 19 或 20 位数字或字母 A–F")
		}
	}
	return value, nil
}
