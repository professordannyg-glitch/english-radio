CREATE TYPE "public"."payment_method" AS ENUM('paypal', 'pix');--> statement-breakpoint
CREATE TYPE "public"."script_request_status" AS ENUM('pending_payment', 'paid', 'sent');--> statement-breakpoint
CREATE TABLE "script_requests" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"reference" text NOT NULL,
	"name" text NOT NULL,
	"email" text NOT NULL,
	"lesson_id" uuid,
	"lesson_title" text NOT NULL,
	"lesson_level" "asset_level",
	"payment_method" "payment_method" NOT NULL,
	"price_usd" double precision NOT NULL,
	"status" "script_request_status" DEFAULT 'pending_payment' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"paid_at" timestamp with time zone,
	"sent_at" timestamp with time zone,
	CONSTRAINT "script_requests_reference_unique" UNIQUE("reference")
);
--> statement-breakpoint
ALTER TABLE "script_requests" ADD CONSTRAINT "script_requests_lesson_id_assets_id_fk" FOREIGN KEY ("lesson_id") REFERENCES "public"."assets"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "script_requests_created_at_idx" ON "script_requests" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "script_requests_email_idx" ON "script_requests" USING btree ("email");