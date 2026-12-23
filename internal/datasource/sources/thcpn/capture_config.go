package thcpn

import "thcpn-gin/internal/datasource/platform"

func CaptureConfigSpec() platform.CaptureConfigSpec {
	return platform.CaptureConfigSpec{
		Sensors: []platform.CaptureFieldRule{
			{Key: "model", Path: "sensorType", Kind: "text", PlatformOnly: true}, {Key: "description", Path: "description", Kind: "text", PlatformOnly: true},
			{Key: "driver", Path: "sensor", Kind: "text"}, {Key: "port", Path: "port", Kind: "text"},
			{Key: "channel", Path: "port_num", Kind: "integer"}, {Key: "command", Path: "params.command", Kind: "text"},
			{Key: "wait_time", Path: "params.wait_time", Kind: "integer"},
		},
		Metrics: []platform.CaptureFieldRule{
			{Key: "name", Path: "info.name", Kind: "text", PlatformOnly: true}, {Key: "unit", Path: "info.unit", Kind: "text", PlatformOnly: true},
			{Key: "decode", Path: "decode", Kind: "text"}, {Key: "index", Path: "info.index", Kind: "integer", Hidden: true},
			{Key: "min", Path: "info.min", Kind: "number", Hidden: true}, {Key: "max", Path: "info.max", Kind: "number", Hidden: true},
		},
		Cameras: []platform.CaptureFieldRule{
			{Key: "name", Path: "name", Kind: "text", PlatformOnly: true}, {Key: "description", Path: "desc", Kind: "text", PlatformOnly: true},
			{Key: "model", Path: "sensorType", Kind: "text", PlatformOnly: true}, {Key: "port", Path: "port", Kind: "text"},
			{Key: "channel", Path: "port_num", Kind: "integer"},
		},
		LegacySensors: []platform.CaptureFieldRule{{Key: "name", Path: "desc", Kind: "text", PlatformOnly: true}, {Key: "unit", Path: "unit", Kind: "text", PlatformOnly: true}},
		LegacyCameras: []platform.CaptureFieldRule{{Key: "name", Path: "desc", Kind: "text"}},
	}
}
