ALTER TABLE "oauth_mcp_access_tokens" ADD COLUMN "source_two_factor_at" bigint;--> statement-breakpoint
ALTER TABLE "oauth_mcp_authorization_codes" ADD COLUMN "source_two_factor_at" bigint;--> statement-breakpoint
ALTER TABLE "oauth_mcp_refresh_tokens" ADD COLUMN "source_two_factor_at" bigint;