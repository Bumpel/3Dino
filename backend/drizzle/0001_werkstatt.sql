CREATE TABLE "flags" (
	"id" serial PRIMARY KEY NOT NULL,
	"file_sha" varchar(64) NOT NULL,
	"user_id" integer NOT NULL,
	"note" varchar(300),
	"suggested_part" varchar(40),
	"status" text DEFAULT 'open' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"resolved_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "library_sources" (
	"id" serial PRIMARY KEY NOT NULL,
	"path" text NOT NULL,
	"size_bytes" bigint NOT NULL,
	"mtime_ms" bigint NOT NULL,
	"model_id" integer,
	"state" text NOT NULL,
	"error" text,
	"scanned_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "library_sources_path_unique" UNIQUE("path")
);
--> statement-breakpoint
CREATE TABLE "lists" (
	"id" serial PRIMARY KEY NOT NULL,
	"user_id" integer NOT NULL,
	"name" varchar(90) NOT NULL,
	"kind" text NOT NULL,
	"data" jsonb NOT NULL,
	"thumbnail_key" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "marks" (
	"user_id" integer NOT NULL,
	"file_sha" varchar(64) NOT NULL,
	"favourite" boolean DEFAULT false NOT NULL,
	"printed" boolean DEFAULT false NOT NULL,
	"painted" boolean DEFAULT false NOT NULL,
	"qty" integer DEFAULT 0 NOT NULL,
	"note" varchar(500),
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "marks_user_id_file_sha_pk" PRIMARY KEY("user_id","file_sha")
);
--> statement-breakpoint
CREATE TABLE "photos" (
	"id" serial PRIMARY KEY NOT NULL,
	"user_id" integer NOT NULL,
	"file_sha" varchar(64) NOT NULL,
	"storage_key" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "print_list_items" (
	"user_id" integer NOT NULL,
	"file_id" integer NOT NULL,
	"added_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "print_list_items_user_id_file_id_pk" PRIMARY KEY("user_id","file_id")
);
--> statement-breakpoint
CREATE TABLE "print_log" (
	"id" serial PRIMARY KEY NOT NULL,
	"user_id" integer NOT NULL,
	"file_sha" varchar(64) NOT NULL,
	"file_name" varchar(300) NOT NULL,
	"model_title" varchar(200),
	"date" date NOT NULL,
	"result" text NOT NULL,
	"resin" varchar(120),
	"settings" varchar(200),
	"note" varchar(500),
	"fixed" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "recipe_links" (
	"user_id" integer NOT NULL,
	"file_sha" varchar(64) NOT NULL,
	"recipe_id" integer NOT NULL,
	CONSTRAINT "recipe_links_user_id_file_sha_pk" PRIMARY KEY("user_id","file_sha")
);
--> statement-breakpoint
CREATE TABLE "recipes" (
	"id" serial PRIMARY KEY NOT NULL,
	"user_id" integer NOT NULL,
	"name" varchar(90) NOT NULL,
	"faction" varchar(100),
	"paints" text DEFAULT '' NOT NULL,
	"steps" text DEFAULT '' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "rosters" (
	"id" serial PRIMARY KEY NOT NULL,
	"user_id" integer NOT NULL,
	"name" varchar(90) NOT NULL,
	"faction" varchar(100),
	"units" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "scale_fixes" (
	"file_sha" varchar(64) PRIMARY KEY NOT NULL,
	"factor" real NOT NULL,
	"why" varchar(300) NOT NULL,
	"from_mm" real,
	"to_mm" real,
	"source" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "similar_vectors" (
	"file_sha" varchar(64) PRIMARY KEY NOT NULL,
	"vec" real[] NOT NULL
);
--> statement-breakpoint
CREATE TABLE "user_settings" (
	"user_id" integer NOT NULL,
	"key" varchar(100) NOT NULL,
	"value" jsonb NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "user_settings_user_id_key_pk" PRIMARY KEY("user_id","key")
);
--> statement-breakpoint
CREATE TABLE "wanted" (
	"id" serial PRIMARY KEY NOT NULL,
	"user_id" integer NOT NULL,
	"name" varchar(90) NOT NULL,
	"note" varchar(300),
	"since_model_id" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "model_files" ADD COLUMN "sha1" varchar(40);--> statement-breakpoint
ALTER TABLE "model_files" ADD COLUMN "dir" varchar(300) DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "model_files" ADD COLUMN "title" varchar(200);--> statement-breakpoint
ALTER TABLE "model_files" ADD COLUMN "part" varchar(40);--> statement-breakpoint
ALTER TABLE "model_files" ADD COLUMN "support" text;--> statement-breakpoint
ALTER TABLE "model_files" ADD COLUMN "tags" text;--> statement-breakpoint
ALTER TABLE "model_files" ADD COLUMN "base_mm" varchar(30);--> statement-breakpoint
ALTER TABLE "model_files" ADD COLUMN "shells" integer;--> statement-breakpoint
ALTER TABLE "model_files" ADD COLUMN "open_edges" integer;--> statement-breakpoint
ALTER TABLE "model_files" ADD COLUMN "render_state" text DEFAULT 'pending' NOT NULL;--> statement-breakpoint
ALTER TABLE "model_files" ADD COLUMN "view_key" text;--> statement-breakpoint
ALTER TABLE "model_files" ADD COLUMN "user_edited" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "models" ADD COLUMN "unit" varchar(120);--> statement-breakpoint
ALTER TABLE "models" ADD COLUMN "utype" varchar(60);--> statement-breakpoint
ALTER TABLE "models" ADD COLUMN "era" varchar(60);--> statement-breakpoint
ALTER TABLE "models" ADD COLUMN "armour" varchar(120);--> statement-breakpoint
ALTER TABLE "models" ADD COLUMN "folder" varchar(200);--> statement-breakpoint
ALTER TABLE "models" ADD COLUMN "source" text;--> statement-breakpoint
ALTER TABLE "flags" ADD CONSTRAINT "flags_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "library_sources" ADD CONSTRAINT "library_sources_model_id_models_id_fk" FOREIGN KEY ("model_id") REFERENCES "public"."models"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lists" ADD CONSTRAINT "lists_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "marks" ADD CONSTRAINT "marks_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "photos" ADD CONSTRAINT "photos_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "print_list_items" ADD CONSTRAINT "print_list_items_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "print_list_items" ADD CONSTRAINT "print_list_items_file_id_model_files_id_fk" FOREIGN KEY ("file_id") REFERENCES "public"."model_files"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "print_log" ADD CONSTRAINT "print_log_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "recipe_links" ADD CONSTRAINT "recipe_links_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "recipe_links" ADD CONSTRAINT "recipe_links_recipe_id_recipes_id_fk" FOREIGN KEY ("recipe_id") REFERENCES "public"."recipes"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "recipes" ADD CONSTRAINT "recipes_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rosters" ADD CONSTRAINT "rosters_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_settings" ADD CONSTRAINT "user_settings_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "wanted" ADD CONSTRAINT "wanted_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "flags_sha_idx" ON "flags" USING btree ("file_sha");--> statement-breakpoint
CREATE INDEX "photos_sha_idx" ON "photos" USING btree ("file_sha");--> statement-breakpoint
CREATE INDEX "print_log_user_idx" ON "print_log" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "model_files_sha_idx" ON "model_files" USING btree ("sha256");--> statement-breakpoint
CREATE INDEX "model_files_render_idx" ON "model_files" USING btree ("render_state");--> statement-breakpoint
CREATE INDEX "models_source_idx" ON "models" USING btree ("source");