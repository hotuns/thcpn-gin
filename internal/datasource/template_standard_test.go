package datasource

import (
	"strings"
	"testing"

	"thcpn-gin/internal/apperr"
	"thcpn-gin/internal/datasource/platform"
	"thcpn-gin/internal/testdb"
)

func TestSensorTemplateRequiresStandardsForNewFields(t *testing.T) {
	db := testdb.Open(t, 0)
	ctx := t.Context()
	admin := testdb.Admin(t, db)
	service := NewService(db)
	if _, err := db.Exec(ctx, "UPDATE standard_metrics SET enabled=false WHERE code='air_temp'"); err != nil {
		t.Fatal(err)
	}
	for _, family := range []string{platform.SourceFamilyTHCPN, platform.SourceFamilyLoRaWANV2} {
		t.Run(family, func(t *testing.T) {
			template := func(keys ...string) platform.SensorTemplateWriteInput {
				var wire []any
				var fields []map[string]any
				var names []any
				for _, key := range keys {
					wire = append(wire, map[string]any{"key": key})
					fields = append(fields, map[string]any{"key": key, "info": map[string]any{"name": "土壤温度", "unit": "℃"}, "standard_code": "soil_temp"})
					names = append(names, key)
				}
				params := map[string]any{"contents": wire}
				variant := map[string]any{"params": params}
				if family == platform.SourceFamilyLoRaWANV2 {
					variant = map[string]any{"content": []any{[]any{"iic", []any{"test", "0x44", names}}}}
				}
				return platform.SensorTemplateWriteInput{SensorType: "test", ActorID: admin, Port: "485", Driver: "modbusrtu", Params: params, Metrics: fields, Variants: map[string]map[string]any{family: variant}}
			}
			invalid := func(err error) {
				t.Helper()
				if apperr.KindOf(err) != apperr.KindInvalidArgument {
					t.Fatalf("expected invalid argument, got %v", err)
				}
			}
			for _, bad := range []any{nil, "", " ", "unknown", "air_temp", 12} {
				input := template("st", "st2")
				input.Metrics[1]["standard_code"] = bad
				_, err := service.CreateSensorTemplate(ctx, input)
				invalid(err)
			}
			_, err := service.CreateSensorTemplate(ctx, template("st", "st"))
			invalid(err)
			created, err := service.CreateSensorTemplate(ctx, template("st", "st2"))
			if err != nil || len(created.Metrics) != 2 || created.Metrics[1].StandardCode != "soil_temp" || created.Metrics[1].Key != "st2" {
				t.Fatalf("repeated measurement %v %+v", err, created)
			}
			if strings.Contains(string(platform.MustJSON(created.Variants)), "standard_code") {
				t.Fatal("standard leaked into native variant")
			}
			unlinked := template("st", "st2")
			delete(unlinked.Metrics[1], "standard_code")
			_, err = service.UpdateSensorTemplate(ctx, created.ID, unlinked)
			invalid(err)
			// Simulate a template from before standard associations, with one disabled
			// reference and one unclassified field. Saving its protocol must stay possible.
			if _, err = db.Exec(ctx, `UPDATE sensor_templates SET metrics=jsonb_set(metrics #- '{1,standard_code}','{0,standard_code}','"air_temp"') WHERE id=$1`, created.ID); err != nil {
				t.Fatal(err)
			}
			unlinked.Metrics[0]["standard_code"] = "air_temp"
			unlinked.Description = "updated"
			updated, err := service.UpdateSensorTemplate(ctx, created.ID, unlinked)
			if err != nil || updated.Description != "updated" || updated.Metrics[1].StandardCode != "" {
				t.Fatalf("legacy edit %v %+v", err, updated)
			}
			copyInput := template("st", "st2")
			delete(copyInput.Metrics[1], "standard_code")
			_, err = service.CreateSensorTemplate(ctx, copyInput)
			invalid(err)
			renamed := template("st", "st3")
			delete(renamed.Metrics[1], "standard_code")
			_, err = service.UpdateSensorTemplate(ctx, created.ID, renamed)
			invalid(err)
			added := template("st", "st2", "st3")
			delete(added.Metrics[2], "standard_code")
			_, err = service.UpdateSensorTemplate(ctx, created.ID, added)
			invalid(err)
			updated, err = service.UpdateSensorTemplate(ctx, created.ID, template("st", "st2", "st3"))
			if err != nil || len(updated.Metrics) != 3 || updated.Metrics[1].StandardCode != "soil_temp" {
				t.Fatalf("complete old template %v %+v", err, updated)
			}
		})
	}
}
