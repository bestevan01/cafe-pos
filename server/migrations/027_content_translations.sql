-- 관리자가 입력하는 이름의 번역. (서버 기동 때 server.js가 자동으로 적용한다 — 이 파일은 기록용)
--
-- 026(메뉴 이름)과 같은 방식이다. 한국어 값은 그대로 '기본 이름'이자 키로 두고(지난 기록이 그 문구를 복사해 갖는다),
-- 번역은 화면에 보일 때만 쓴다. 비어 있으면(NULL) 한국어를 그대로 보여 준다.
-- 점검 안내 문구의 번역은 store_settings의 hygiene_guide_en / hygiene_guide_vi 키에 둔다(컬럼 추가 없음).
--
-- 앱 DB 유저에게 ALTER 권한이 없으면 이 SQL을 한 번 수동 실행해야 한다.

ALTER TABLE events          ADD COLUMN name_en  VARCHAR(255) NULL, ADD COLUMN name_vi  VARCHAR(255) NULL;
ALTER TABLE hygiene_items   ADD COLUMN label_en VARCHAR(200) NULL, ADD COLUMN label_vi VARCHAR(200) NULL;
ALTER TABLE hygiene_slots   ADD COLUMN label_en VARCHAR(50)  NULL, ADD COLUMN label_vi VARCHAR(50)  NULL;
ALTER TABLE inventory_slots ADD COLUMN label_en VARCHAR(50)  NULL, ADD COLUMN label_vi VARCHAR(50)  NULL;
ALTER TABLE inventory_items ADD COLUMN name_en  VARCHAR(100) NULL, ADD COLUMN name_vi  VARCHAR(100) NULL;
ALTER TABLE inventory_units ADD COLUMN name_en  VARCHAR(20)  NULL, ADD COLUMN name_vi  VARCHAR(20)  NULL;

-- 원가 분석 원재료 이름
ALTER TABLE ingredients ADD COLUMN name_en VARCHAR(100) NULL;
ALTER TABLE ingredients ADD COLUMN name_vi VARCHAR(100) NULL;
