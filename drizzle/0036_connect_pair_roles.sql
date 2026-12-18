-- PC 연결 도구 설치 마법사: 한 번의 코드로 여러 역할 연결, MCP 키 함께 발급(선택), PC 이름 표시
-- issued: 승인 시 발급한 키(JSON). PC가 한 번 받아 가면 행째 삭제, 10분이 지나면 만료 삭제
ALTER TABLE `ieum_connect_pair` ADD `roles` text;
ALTER TABLE `ieum_connect_pair` ADD `mcp` integer DEFAULT 0 NOT NULL;
ALTER TABLE `ieum_connect_pair` ADD `host` text;
ALTER TABLE `ieum_connect_pair` ADD `issued` text;
