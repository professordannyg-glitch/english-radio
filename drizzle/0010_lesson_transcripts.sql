CREATE TABLE "lesson_transcripts" (
	"asset_id" uuid PRIMARY KEY NOT NULL,
	"lines" jsonb NOT NULL,
	"source" text NOT NULL,
	"version" text NOT NULL,
	"has_portuguese" boolean DEFAULT false NOT NULL,
	"estimated_lines" integer DEFAULT 0 NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "lesson_transcripts" ADD CONSTRAINT "lesson_transcripts_asset_id_assets_id_fk" FOREIGN KEY ("asset_id") REFERENCES "public"."assets"("id") ON DELETE cascade ON UPDATE no action;