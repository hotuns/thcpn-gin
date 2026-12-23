-- The catalogue belongs to the platform. Do not rewrite any source data or stream.
CREATE TABLE standard_metrics (
    code text PRIMARY KEY CHECK (code ~ '^[a-z][a-z0-9_]{0,63}$'),
    name text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 100),
    unit text NOT NULL CHECK (length(btrim(unit)) BETWEEN 1 AND 40),
    short_key text NOT NULL CHECK (short_key ~ '^[a-z][a-z0-9]{0,7}$'),
    enabled boolean NOT NULL DEFAULT true,
    revision integer NOT NULL DEFAULT 1,
    UNIQUE (name, unit)
);

INSERT INTO standard_metrics (code,name,unit,short_key) VALUES
 ('air_temp','空气温度','°C','at'),
 ('humidity','相对湿度','%','rh'),
 ('soil_water','土壤水分','%','sw'),
 ('soil_temp','土壤温度','°C','st'),
 ('rain','降雨量','mm','rn'),
 ('wind','风速','m/s','ws'),
 ('wind_direction','风向角','°','wd'),
 ('co2','二氧化碳浓度','ppm','co2'),
 ('co2_light_chamber','明室二氧化碳浓度','ppm','lc'),
 ('co2_dark_chamber','暗室二氧化碳浓度','ppm','dc'),
 ('pressure','气压','hPa','bp'),
 ('light','照度','lx','lx'),
 ('pm25','PM2.5 质量浓度','µg/m³','pm25'),
 ('pm10','PM10 质量浓度','µg/m³','pm10'),
 ('tsp','总悬浮颗粒物质量浓度','µg/m³','tsp'),
 ('visibility','能见度','m','vis'),
 ('water_temp','水温','°C','wt'),
 ('solar','总辐射','W/m²','sr'),
 ('par','光合有效辐射光子通量密度','µmol/(m²·s)','par');

CREATE TABLE stream_observations (
    stream_id uuid PRIMARY KEY REFERENCES data_streams(id) ON DELETE CASCADE,
    standard_code text REFERENCES standard_metrics(code),
    position_text text NOT NULL DEFAULT '' CHECK (length(position_text)<=100),
    depth_cm double precision CHECK (depth_cm BETWEEN 0 AND 1000000),
    height_cm double precision CHECK (height_cm BETWEEN 0 AND 1000000),
    origin text NOT NULL CHECK (origin IN ('template','manual')),
    revision integer NOT NULL DEFAULT 1,
    updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX stream_observations_standard ON stream_observations(standard_code);
COMMENT ON TABLE stream_observations IS 'Optional platform metadata. An explicit unassignment is retained to prevent automatic reclassification.';
