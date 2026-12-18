-- MCP 키 만료 유예를 비서 브라우저와 분리: 브라우저를 새로 승인해도 오래 안 쓴 MCP 키가 되살아나지 않는다
-- 기존 키는 0037에서 받은 유예(그 날부터 60일)를 그대로 이어받는다
ALTER TABLE ieum_link ADD COLUMN mcp_grace INTEGER;
--> statement-breakpoint
UPDATE ieum_link SET mcp_grace = grace WHERE mcp_hash IS NOT NULL;
