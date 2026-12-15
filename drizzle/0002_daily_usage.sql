CREATE TABLE "daily_usage" (
	"day" date PRIMARY KEY NOT NULL,
	"matches" integer DEFAULT 0 NOT NULL,
	"crisis" integer DEFAULT 0 NOT NULL,
	"exhausted" integer DEFAULT 0 NOT NULL,
	"errors" integer DEFAULT 0 NOT NULL,
	"classifier_failures" integer DEFAULT 0 NOT NULL,
	"rerank_failures" integer DEFAULT 0 NOT NULL,
	"budget_skips" integer DEFAULT 0 NOT NULL,
	"skips" integer DEFAULT 0 NOT NULL,
	"neurons" double precision DEFAULT 0 NOT NULL
);
