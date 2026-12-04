CREATE TABLE "files" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"share_token" text NOT NULL,
	"manage_token_hash" text NOT NULL,
	"original_name" text NOT NULL,
	"mime_type" text NOT NULL,
	"size_bytes" bigint NOT NULL,
	"storage_key" text NOT NULL,
	"password_hash" text,
	"max_downloads" integer NOT NULL,
	"download_count" integer DEFAULT 0 NOT NULL,
	"active_downloads" integer DEFAULT 0 NOT NULL,
	"last_download_started_at" timestamp with time zone,
	"status" text DEFAULT 'active' NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"cleanup_claimed_at" timestamp with time zone,
	"deleted_at" timestamp with time zone,
	CONSTRAINT "files_share_token_unique" UNIQUE("share_token"),
	CONSTRAINT "files_storage_key_unique" UNIQUE("storage_key"),
	CONSTRAINT "files_status_check" CHECK ("files"."status" in ('active','expired','revoked','deleting','deleted')),
	CONSTRAINT "files_max_downloads_check" CHECK ("files"."max_downloads" >= 1),
	CONSTRAINT "files_download_count_check" CHECK ("files"."download_count" >= 0 and "files"."download_count" <= "files"."max_downloads"),
	CONSTRAINT "files_active_downloads_check" CHECK ("files"."active_downloads" >= 0)
);
--> statement-breakpoint
CREATE INDEX "files_status_expires_idx" ON "files" USING btree ("status","expires_at");