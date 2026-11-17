CREATE TABLE "analytics_goals" (
	"name" text PRIMARY KEY NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "analytics_goals_daily" (
	"site" text DEFAULT '' NOT NULL,
	"day" date NOT NULL,
	"goal" text NOT NULL,
	"path" text NOT NULL,
	"count" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "analytics_goals_daily_site_day_goal_path_pk" PRIMARY KEY("site","day","goal","path")
);
--> statement-breakpoint
ALTER TABLE "analytics_goals" ADD CONSTRAINT "analytics_goals_created_by_team_members_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."team_members"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "analytics_goals_daily_day_idx" ON "analytics_goals_daily" USING btree ("day");