CREATE TABLE "analytics_paths" (
	"site" text DEFAULT '' NOT NULL,
	"day" date NOT NULL,
	"from_path" text NOT NULL,
	"to_path" text NOT NULL,
	"views" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "analytics_paths_site_day_from_path_to_path_pk" PRIMARY KEY("site","day","from_path","to_path")
);
--> statement-breakpoint
CREATE INDEX "analytics_paths_day_idx" ON "analytics_paths" USING btree ("day");