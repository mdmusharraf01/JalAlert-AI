# JalAlert data cleaning audit

## Results
- Groundwater source rows: 18,851; Kalaburagi rows after filtering and deduplication: 1209.
- Kalaburagi groundwater stations: 116.
- Groundwater village-name values: 104. These are station metadata, not proof that every village has monitoring coverage.
- Village roster rows after census-code deduplication: 918.
- Duplicate village-name rows: 61; duplicate census-code rows: 0.
- Supply-field missing percentages: {"jjm_total_households": 100.0, "households_with_functional_tap_connection": 100.0, "fhtc_coverage_percent": 100.0, "village_has_piped_water_supply": 100.0, "pws_scheme_name": 100.0, "water_source_type": 100.0, "supply_frequency_days_per_week": 100.0, "supply_hours_per_day": 100.0, "water_supply_lpcd": 100.0}
- State PWS/FHTC Kalaburagi row: {"serial_no": 17, "district": "Kalaburagi", "total_villages": 856, "villages_without_pws": 0, "hh_without_tap_connections": 0, "hh_with_private_connections": 0, "villages_with_pws": 856, "total_households": 456036, "households_with_tap_connection": 371869, "villages_100pct_fhtc": 430, "villages_below_100pct_fhtc": 426, "district_key": "KALABURAGI"}

## Cleaning rules
- Trimmed leading/trailing whitespace and collapsed repeated spaces in text fields.
- Normalized matching keys to uppercase; original display values retained.
- Parsed groundwater date using day-first format.
- Converted measurement and count fields to numeric; unparseable/blank values remain null.
- Filtered groundwater records to District=Kalaburagi (case-insensitive).
- Removed exact duplicate groundwater station/date/measurement/location records.
- Removed duplicate village roster rows by census_village_code only.
- Parsed PWS file using its second header row; excluded total row.
- No missing village water-supply measurements were imputed.

## Limitations
- Groundwater monitoring station readings are not automatically village-wide groundwater measurements.
- Village-wise water-supply columns are blank in the uploaded roster; this is a village roster/population dataset, not measured supply data.
- Taluk scarcity counts do not identify which villages are affected.
- The 2026 scarcity table has an internal inconsistency: taluk counts sum to 286 while the source-reported district total is 283.
- State PWS/FHTC figures are district-level and cannot be copied to each village.
- Population is Census 2011; demand estimates based on it are estimates, not current measured demand.
