CREATE TABLE "analytics_campaigns" (
	"site" text DEFAULT '' NOT NULL,
	"day" date NOT NULL,
	"source" text NOT NULL,
	"medium" text NOT NULL,
	"campaign" text NOT NULL,
	"views" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "analytics_campaigns_site_day_source_medium_campaign_pk" PRIMARY KEY("site","day","source","medium","campaign")
);
--> statement-breakpoint
CREATE INDEX "analytics_campaigns_day_idx" ON "analytics_campaigns" USING btree ("day");