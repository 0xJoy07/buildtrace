CREATE TABLE "artifacts" (
	"project_id" uuid NOT NULL,
	"key" text NOT NULL,
	"kind" text NOT NULL,
	"checksum" text NOT NULL,
	"version" text NOT NULL,
	"size" bigint NOT NULL,
	"expires" timestamp with time zone,
	CONSTRAINT "artifacts_project_id_key_pk" PRIMARY KEY("project_id","key")
);
--> statement-breakpoint
CREATE TABLE "chapters" (
	"project_id" uuid NOT NULL,
	"idx" integer NOT NULL,
	"title" text NOT NULL,
	"start" double precision NOT NULL,
	"end" double precision NOT NULL,
	"markdown" text NOT NULL,
	"sources" jsonb NOT NULL,
	"gaps" jsonb NOT NULL,
	"status" text NOT NULL,
	CONSTRAINT "chapters_project_id_idx_pk" PRIMARY KEY("project_id","idx")
);
--> statement-breakpoint
CREATE TABLE "projects" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"video_id" text NOT NULL,
	"url" text NOT NULL,
	"mode" text NOT NULL,
	"repo" text,
	"commit" text,
	"title" text,
	"verdict" text,
	"reason" text,
	"deliverable" text,
	"evidence" jsonb,
	"classifier" text,
	"status" text DEFAULT 'queued' NOT NULL,
	"stage" text DEFAULT 'queued' NOT NULL,
	"done" integer DEFAULT 0 NOT NULL,
	"total" integer,
	"gaps" jsonb,
	"error" text,
	"attempts" integer DEFAULT 0 NOT NULL,
	"owner" uuid,
	"lease" timestamp with time zone,
	"available" timestamp with time zone DEFAULT now() NOT NULL,
	"created" timestamp with time zone DEFAULT now() NOT NULL,
	"updated" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "repo_mode" CHECK (("projects"."mode"='repo' and "projects"."repo" is not null) or ("projects"."mode"='video' and "projects"."repo" is null))
);
--> statement-breakpoint
ALTER TABLE "artifacts" ADD CONSTRAINT "artifacts_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chapters" ADD CONSTRAINT "chapters_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "by_video" ON "projects" USING btree ("video_id");--> statement-breakpoint
CREATE INDEX "queue" ON "projects" USING btree ("status","available");