CREATE TABLE "station_days" (
	"day_index" integer PRIMARY KEY NOT NULL,
	"template_id" uuid NOT NULL,
	"rotation" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "station_settings" (
	"id" integer PRIMARY KEY DEFAULT 1 NOT NULL,
	"auto_daily" boolean DEFAULT true NOT NULL
);
--> statement-breakpoint
ALTER TABLE "station_days" ADD CONSTRAINT "station_days_template_id_templates_id_fk" FOREIGN KEY ("template_id") REFERENCES "public"."templates"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
INSERT INTO "station_settings" ("id", "auto_daily") VALUES (1, true) ON CONFLICT DO NOTHING;
