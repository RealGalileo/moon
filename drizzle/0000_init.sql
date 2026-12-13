CREATE EXTENSION IF NOT EXISTS vector;
--> statement-breakpoint
CREATE TABLE "feedback" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "feedback_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"quote_id" text NOT NULL,
	"kind" text NOT NULL,
	"reason" text,
	"consent" boolean DEFAULT false NOT NULL,
	"user_text" text,
	"locale" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "feedback_text_needs_consent" CHECK ("feedback"."user_text" is null or "feedback"."consent")
);
--> statement-breakpoint
CREATE TABLE "quotes" (
	"id" text PRIMARY KEY NOT NULL,
	"status" text NOT NULL,
	"reviewed_at" text,
	"quote_original" text,
	"original_lang" text,
	"quote_zh_hans" text,
	"quote_zh_hant" text,
	"quote_en" text,
	"context_original" text,
	"context_zh_hans" text,
	"context_zh_hant" text,
	"context_en" text,
	"context_reviewed_at" text,
	"author_zh_hans" text,
	"author_zh_hant" text,
	"author_en" text,
	"work_zh_hans" text,
	"work_zh_hant" text,
	"work_en" text,
	"year" text,
	"source" text,
	"translation_source" text,
	"situation_zh_hans" text,
	"situation_zh_hant" text,
	"situation_en" text,
	"situation_tags" text[] DEFAULT '{}'::text[] NOT NULL,
	"emotion_tags" text[] DEFAULT '{}'::text[] NOT NULL,
	"tone" text,
	"embedding" vector(1536),
	"embedding_key" text,
	"imported_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "feedback" ADD CONSTRAINT "feedback_quote_id_quotes_id_fk" FOREIGN KEY ("quote_id") REFERENCES "public"."quotes"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "feedback_quote_idx" ON "feedback" USING btree ("quote_id");--> statement-breakpoint
CREATE INDEX "quotes_status_idx" ON "quotes" USING btree ("status");--> statement-breakpoint
CREATE INDEX "quotes_embedding_idx" ON "quotes" USING hnsw ("embedding" vector_cosine_ops);--> statement-breakpoint
CREATE VIEW "public"."live_quotes" AS (select "id", "status", "reviewed_at", "quote_original", "original_lang", "quote_zh_hans", "quote_zh_hant", "quote_en", "context_original", "context_zh_hans", "context_zh_hant", "context_en", "context_reviewed_at", "author_zh_hans", "author_zh_hant", "author_en", "work_zh_hans", "work_zh_hant", "work_en", "year", "source", "translation_source", "situation_zh_hans", "situation_zh_hant", "situation_en", "situation_tags", "emotion_tags", "tone", "embedding", "embedding_key", "imported_at" from "quotes" where "quotes"."status" = 'reviewed' and "quotes"."embedding" is not null);