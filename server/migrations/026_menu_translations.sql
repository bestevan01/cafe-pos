-- 메뉴 이름 번역. (서버 기동 때 server.js가 자동으로 적용한다 — 이 파일은 기록용)
--
-- menu.name(한국어)은 그대로 '기본 이름'이자 키다. 주문 항목(order_items.menu_name)·이벤트 대상 메뉴
-- (target_menus)·레시피가 모두 이 이름으로 메뉴를 찾기 때문에 바꾸지 않는다.
-- 번역은 화면에 보일 때만 쓰고, 비어 있으면(NULL) 한국어 이름을 그대로 보여 준다.
-- 지난 주문도 항목 이름으로 이 표를 찾아 현재 번역을 보여 준다(메뉴가 지워졌으면 한국어 그대로).
--
-- 앱 DB 유저에게 ALTER 권한이 없으면 이 SQL을 한 번 수동 실행해야 한다.

ALTER TABLE menu
    ADD COLUMN name_en VARCHAR(100) NULL,
    ADD COLUMN name_vi VARCHAR(100) NULL;
