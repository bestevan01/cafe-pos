-- 계정별 표시 언어. (서버 기동 때 server.js가 자동으로 적용한다 — 이 파일은 기록용)
--
-- 로그인·회원가입 화면은 기기 언어를 감지해 보여 주고(저장 안 함), 로그인한 뒤에는 이 값을 쓴다.
-- 푸시 알림처럼 서버가 문장을 만드는 곳도 이 값을 보고 그 사람의 언어로 보낸다.
--
-- 허용 값은 server/utils/languages.js의 SUPPORTED_LANGUAGES와 같다(ko, en, vi).
-- CHECK 제약은 두지 않는다 — 언어를 추가할 때 마이그레이션 없이 코드만 고치기 위해서다.
-- 기존 계정은 모두 한국어를 쓰고 있었으므로 기본값은 'ko'.
--
-- 앱 DB 유저에게 ALTER 권한이 없으면 이 SQL을 한 번 수동 실행해야 한다.

ALTER TABLE users
    ADD COLUMN language VARCHAR(5) NOT NULL DEFAULT 'ko';
