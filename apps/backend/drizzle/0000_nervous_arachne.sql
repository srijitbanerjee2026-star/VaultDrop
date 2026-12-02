CREATE TABLE "files" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"upload_group_id" uuid,
	"share_token" varchar(128) NOT NULL,
	"original_file_name" varchar(255) NOT NULL,
	"stored_file_name" varchar(255) NOT NULL,
	"storage_path" text NOT NULL,
	"storage_provider" varchar(32) DEFAULT 'local' NOT NULL,
	"file_size" bigint NOT NULL,
	"mime_type" varchar(255) NOT NULL,
	"password_hash" text,
	"expires_at" timestamp with time zone NOT NULL,
	"download_limit" integer NOT NULL,
	"downloads_used" integer DEFAULT 0 NOT NULL,
	"status" varchar(20) DEFAULT 'active' NOT NULL,
	"is_deleted" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "files_share_token_unique" UNIQUE("share_token"),
	CONSTRAINT "files_stored_file_name_unique" UNIQUE("stored_file_name"),
	CONSTRAINT "chk_files_file_size_positive" CHECK ("files"."file_size" > 0 AND "files"."file_size" <= 104857600),
	CONSTRAINT "chk_files_download_limit_positive" CHECK ("files"."download_limit" > 0),
	CONSTRAINT "chk_files_downloads_used_bounds" CHECK ("files"."downloads_used" >= 0 AND "files"."downloads_used" <= "files"."download_limit"),
	CONSTRAINT "chk_files_status_valid" CHECK ("files"."status" IN ('active', 'expired', 'deleted'))
);
--> statement-breakpoint
CREATE INDEX "idx_files_expires_at" ON "files" USING btree ("expires_at");--> statement-breakpoint
CREATE INDEX "idx_files_active_cleanup" ON "files" USING btree ("is_deleted","expires_at");--> statement-breakpoint
CREATE INDEX "idx_files_upload_group_id" ON "files" USING btree ("upload_group_id");