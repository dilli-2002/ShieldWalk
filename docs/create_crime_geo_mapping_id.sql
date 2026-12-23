/*
Important Preparation Steps: Create vic_sa2_area and vic_sa3_area before running this script.
How to create vic_sa2_area and vic_sa3_area:
 -Import SA3_2021_AUST_GDA2020 and SA2_2021_AUST_GDA2020 boundaries shp dataset from ABS Statistical Area boundary dataset.
 -Then run the following query:
*/
DROP TABLE IF EXISTS public.vic_sa3_area;
CREATE TABLE public.vic_sa3_area AS
SELECT * FROM public.SA3_2021_AUST_GDA2020
WHERE STE_NAME21 = 'Victoria'

DROP TABLE IF EXISTS public.vic_sa2_area;
CREATE TABLE public.vic_sa2_area AS
SELECT * FROM public.SA2_2021_AUST_GDA2020
WHERE STE_NAME21 = 'Victoria'


/*
This script creates a mapping table between crime records and geographic identifiers for User Story 4.1: Suburb-Level Crime statistic insight notification.
Makesure the vic_sa2_area and vic_sa3_area tables are available.

*/

DROP TABLE IF EXISTS public.crime_geo_mapping_id;

CREATE TABLE public.crime_geo_mapping_id AS
WITH MatchCandidates AS (
--Priority 1: SA2 Suburb Exact Match
    SELECT
        c.*, s2.id AS ref_id, 'SA2'::text AS ref_table, 1 AS priority
    FROM public.crime_by_suburb c
    JOIN public.vic_sa2_area s2
        ON LOWER(TRIM(c.cbs_suburb_name)) = LOWER(TRIM(s2."SA2_NAME21"))

    UNION ALL

--Priority 2: SA2 Suburb with State Suffix, Catches: "Newtown (Vic.)", "Maryborough (Vic.)"
    SELECT
        c.*, s2.id, 'SA2'::text, 2
    FROM public.crime_by_suburb c
    JOIN public.vic_sa2_area s2
        ON LOWER(s2."SA2_NAME21") LIKE LOWER(TRIM(c.cbs_suburb_name)) || ' (%'

    UNION ALL
/*
Priority 3: SA2 Suburb with Hyphen Format, Catches: "Dandenong South" -> "Dandenong - South"
Removes spaces around hyphens to match "Dandenong - South" with "Dandenong South" */
    SELECT
        c.*, s2.id, 'SA2'::text, 3
    FROM public.crime_by_suburb c
    JOIN public.vic_sa2_area s2
        ON LOWER(REPLACE(s2."SA2_NAME21", ' - ', ' ')) =
            LOWER(TRIM(c.cbs_suburb_name))

    UNION ALL

--Priority 4: SA2 LGA-Suburb Hyphenated Format,Catches: "Greater Bendigo - Long Gully" matching "Long Gully" with LGA "Greater Bendigo"
    SELECT
        c.*, s2.id, 'SA2'::text, 4
    FROM public.crime_by_suburb c
    JOIN public.vic_sa2_area s2
        ON (
            LOWER(s2."SA2_NAME21") = LOWER(TRIM(c.cbs_lga)) || ' - ' || LOWER(TRIM(c.cbs_suburb_name))
            OR LOWER(s2."SA2_NAME21") LIKE LOWER(TRIM(c.cbs_lga)) || ' - %' || LOWER(TRIM(c.cbs_suburb_name)) || '%'
        )

    UNION ALL

--Priority 5: SA2 LGA + Suburb Compound Match
    SELECT
        c.*, s2.id, 'SA2'::text, 5
    FROM public.crime_by_suburb c
    JOIN public.vic_sa2_area s2
        ON (
            LOWER(s2."SA2_NAME21") LIKE LOWER(TRIM(c.cbs_suburb_name)) || ' - %'
            OR LOWER(s2."SA2_NAME21") LIKE '% - ' || LOWER(TRIM(c.cbs_suburb_name))
        )

    UNION ALL

--Priority 6: SA2 LGA Exact Match
    SELECT
        c.*, s2.id, 'SA2'::text, 6
    FROM public.crime_by_suburb c
    JOIN public.vic_sa2_area s2
        ON LOWER(TRIM(c.cbs_lga)) = LOWER(TRIM(s2."SA2_NAME21"))

    UNION ALL

--Priority 7: SA2 LGA Partial Match
    SELECT
        c.*, s2.id, 'SA2'::text, 7
    FROM public.crime_by_suburb c
    JOIN public.vic_sa2_area s2
        ON LOWER(TRIM(s2."SA2_NAME21")) LIKE LOWER(TRIM(c.cbs_lga)) || ' %'

    UNION ALL

--Priority 8: SA2 Suburb Fuzzy Match,Catches cases where suburb name appears in SA2 name (longer suburbs to avoid false positives)
    SELECT
        c.*, s2.id, 'SA2'::text, 8
    FROM public.crime_by_suburb c
    JOIN public.vic_sa2_area s2
        ON LOWER(s2."SA2_NAME21") LIKE '%' || LOWER(TRIM(c.cbs_suburb_name)) || '%'
        AND CHAR_LENGTH(TRIM(c.cbs_suburb_name)) > 4

    UNION ALL

--Priority 9: SA3 LGA Exact Match
    SELECT
        c.*, s3.id, 'SA3'::text, 9
    FROM public.crime_by_suburb c
    JOIN public.vic_sa3_area s3
        ON LOWER(TRIM(c.cbs_lga)) = LOWER(TRIM(s3."SA3_NAME21"))

    UNION ALL

--Priority 10: SA3 Suburb Fuzzy Match
    SELECT
        c.*, s3.id, 'SA3'::text, 10
    FROM public.crime_by_suburb c
    JOIN public.vic_sa3_area s3
        ON LOWER(s3."SA3_NAME21") LIKE '%' || LOWER(TRIM(c.cbs_suburb_name)) || '%'
        AND CHAR_LENGTH(TRIM(c.cbs_suburb_name)) > 4

    UNION ALL

--Priority 11: SA3 LGA Partial Match
    SELECT
        c.*, s3.id, 'SA3'::text, 11
    FROM public.crime_by_suburb c
    JOIN public.vic_sa3_area s3
        ON (
            LOWER(s3."SA3_NAME21") LIKE LOWER(TRIM(c.cbs_lga)) || ' %'
            OR LOWER(s3."SA3_NAME21") LIKE '%' || LOWER(TRIM(c.cbs_lga))
        )

),
BestMatches AS (
--Ensures only the best (lowest priority number) match is kept per record
    SELECT DISTINCT ON (cbs_year, cbs_lga, cbs_suburb_name, cbs_postcode, cbs_offence_subgroup)
        *
    FROM MatchCandidates
    ORDER BY
        cbs_year, cbs_lga, cbs_suburb_name, cbs_postcode, cbs_offence_subgroup,
        priority ASC
)
SELECT
    c.cbs_year, c.cbs_lga, c.cbs_suburb_name, c.cbs_postcode,
    c.cbs_offence_division, c.cbs_offence_subdivision, c.cbs_offence_subgroup, c.cbs_offence_count,
    COALESCE(m.ref_table, 'no match') AS referenced_table,
    m.ref_id AS referenced_id,
    CASE
        WHEN m.priority = 1 THEN 'SA2 Suburb Exact'
        WHEN m.priority = 2 THEN 'SA2 Suburb (Vic.) Suffix'
        WHEN m.priority = 3 THEN 'SA2 Suburb Hyphen Format'
        WHEN m.priority = 4 THEN 'SA2 LGA-Suburb Hyphenated'
        WHEN m.priority = 5 THEN 'SA2 Suburb Compound'
        WHEN m.priority = 6 THEN 'SA2 LGA Exact'
        WHEN m.priority = 7 THEN 'SA2 LGA Partial'
        WHEN m.priority = 8 THEN 'SA2 Suburb Fuzzy'
        WHEN m.priority = 9 THEN 'SA3 LGA Exact'
        WHEN m.priority = 10 THEN 'SA3 Suburb Fuzzy'
        WHEN m.priority = 11 THEN 'SA3 LGA Partial'
        ELSE 'no match'
    END AS match_method
FROM public.crime_by_suburb c
LEFT JOIN BestMatches m
    ON c.cbs_year = m.cbs_year
    AND c.cbs_lga = m.cbs_lga
    AND c.cbs_suburb_name = m.cbs_suburb_name
    AND c.cbs_postcode = m.cbs_postcode
    AND c.cbs_offence_subgroup = m.cbs_offence_subgroup;
