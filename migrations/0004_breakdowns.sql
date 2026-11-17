CREATE TABLE "analytics_breakdowns" (
	"site" text DEFAULT '' NOT NULL,
	"day" date NOT NULL,
	"kind" text NOT NULL,
	"value" text NOT NULL,
	"views" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "analytics_breakdowns_site_day_kind_value_pk" PRIMARY KEY("site","day","kind","value")
);
--> statement-breakpoint
CREATE INDEX "analytics_breakdowns_day_idx" ON "analytics_breakdowns" USING btree ("day");