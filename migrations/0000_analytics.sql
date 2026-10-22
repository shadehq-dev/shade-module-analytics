CREATE TABLE "analytics_daily" (
	"site" text DEFAULT '' NOT NULL,
	"day" date NOT NULL,
	"path" text NOT NULL,
	"views" integer DEFAULT 0 NOT NULL,
	"visitors" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "analytics_daily_site_day_path_pk" PRIMARY KEY("site","day","path")
);
--> statement-breakpoint
CREATE TABLE "analytics_referrers" (
	"site" text DEFAULT '' NOT NULL,
	"day" date NOT NULL,
	"host" text NOT NULL,
	"views" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "analytics_referrers_site_day_host_pk" PRIMARY KEY("site","day","host")
);
--> statement-breakpoint
CREATE TABLE "analytics_seen" (
	"site" text DEFAULT '' NOT NULL,
	"day" date NOT NULL,
	"hash" text NOT NULL,
	"path" text NOT NULL,
	CONSTRAINT "analytics_seen_site_day_hash_path_pk" PRIMARY KEY("site","day","hash","path")
);
--> statement-breakpoint
CREATE TABLE "analytics_sites" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"origin" text NOT NULL,
	"key" text NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_hit_at" timestamp with time zone,
	CONSTRAINT "analytics_sites_origin_unique" UNIQUE("origin"),
	CONSTRAINT "analytics_sites_key_unique" UNIQUE("key")
);
--> statement-breakpoint
ALTER TABLE "analytics_sites" ADD CONSTRAINT "analytics_sites_created_by_team_members_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."team_members"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "analytics_referrers_day_idx" ON "analytics_referrers" USING btree ("day");