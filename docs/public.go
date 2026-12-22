// Package docs embeds only the public contract in the server binary.
package docs

import _ "embed"

//go:embed open-api.yaml
var OpenAPI []byte
