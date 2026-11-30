CREATE TABLE `automationRules` (
	`id` int AUTO_INCREMENT NOT NULL,
	`businessId` int NOT NULL,
	`type` enum('unanswered_quote','review_request','recurring_reminder','overdue','winback') NOT NULL,
	`enabled` boolean NOT NULL DEFAULT true,
	`config` json,
	`lastRunAt` timestamp,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `automationRules_id` PRIMARY KEY(`id`),
	CONSTRAINT `automationRules_business_type_unique` UNIQUE(`businessId`,`type`)
);
--> statement-breakpoint
CREATE TABLE `automationRuns` (
	`id` int AUTO_INCREMENT NOT NULL,
	`businessId` int NOT NULL,
	`ruleId` int NOT NULL,
	`targetType` varchar(50) NOT NULL,
	`targetId` int NOT NULL,
	`action` varchar(100) NOT NULL,
	`status` enum('queued','sent','skipped','failed') NOT NULL DEFAULT 'queued',
	`detail` text,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `automationRuns_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `businessFeatureFlags` (
	`id` int AUTO_INCREMENT NOT NULL,
	`businessId` int NOT NULL,
	`feature` enum('instant_quotes','ai_assist','measurements','automations','campaigns','financing') NOT NULL,
	`enabled` boolean NOT NULL DEFAULT true,
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `businessFeatureFlags_id` PRIMARY KEY(`id`),
	CONSTRAINT `businessFeatureFlags_business_feature_unique` UNIQUE(`businessId`,`feature`)
);
--> statement-breakpoint
CREATE TABLE `campaignDeliveries` (
	`id` int AUTO_INCREMENT NOT NULL,
	`campaignId` int NOT NULL,
	`businessId` int NOT NULL,
	`clientId` int NOT NULL,
	`channel` enum('email','sms') NOT NULL,
	`status` enum('queued','sent','failed','not_configured') NOT NULL DEFAULT 'queued',
	`error` text,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `campaignDeliveries_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `campaigns` (
	`id` int AUTO_INCREMENT NOT NULL,
	`businessId` int NOT NULL,
	`name` varchar(255) NOT NULL,
	`tagId` int,
	`subject` varchar(255) NOT NULL,
	`body` text NOT NULL,
	`status` enum('draft','scheduled','sent') NOT NULL DEFAULT 'draft',
	`scheduledAt` timestamp,
	`sentAt` timestamp,
	`deliveryNote` text,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `campaigns_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `estimateDraftSuggestions` (
	`id` int AUTO_INCREMENT NOT NULL,
	`businessId` int NOT NULL,
	`estimateId` int,
	`serviceRequestId` int,
	`source` enum('notes','photo','manual') NOT NULL DEFAULT 'notes',
	`provider` enum('deterministic','llm') NOT NULL DEFAULT 'deterministic',
	`suggestedItems` json,
	`status` enum('pending','applied','dismissed') NOT NULL DEFAULT 'pending',
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `estimateDraftSuggestions_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `instantQuoteFlows` (
	`id` int AUTO_INCREMENT NOT NULL,
	`businessId` int NOT NULL,
	`serviceCategoryId` int,
	`name` varchar(255) NOT NULL,
	`active` boolean NOT NULL DEFAULT true,
	`questions` json,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `instantQuoteFlows_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `instantQuotes` (
	`id` int AUTO_INCREMENT NOT NULL,
	`businessId` int NOT NULL,
	`flowId` int NOT NULL,
	`leadId` int,
	`estimateId` int,
	`customerName` varchar(255) NOT NULL,
	`customerEmail` varchar(320) NOT NULL,
	`customerPhone` varchar(20),
	`answers` json,
	`indicativeLow` decimal(10,2) NOT NULL,
	`indicativeHigh` decimal(10,2) NOT NULL,
	`status` enum('pending_review','approved','converted','dismissed') NOT NULL DEFAULT 'pending_review',
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `instantQuotes_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `measurements` (
	`id` int AUTO_INCREMENT NOT NULL,
	`businessId` int NOT NULL,
	`estimateId` int,
	`serviceRequestId` int,
	`kind` enum('fence','roof','lawn','driveway','other') NOT NULL,
	`label` varchar(255) NOT NULL,
	`inputs` json,
	`computedAreaSqFt` decimal(10,2),
	`computedQuantity` decimal(10,2) NOT NULL,
	`unit` enum('sq_ft','linear_ft','each') NOT NULL DEFAULT 'sq_ft',
	`source` enum('manual','photo','satellite') NOT NULL DEFAULT 'manual',
	`photoNote` text,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `measurements_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
ALTER TABLE `leads` MODIFY COLUMN `source` enum('booking','portal','manual','instant_quote') NOT NULL;--> statement-breakpoint
ALTER TABLE `estimates` ADD `financeEligible` boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `invoices` ADD `financeEligible` boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `automationRuns` ADD CONSTRAINT `automationRuns_ruleId_automationRules_id_fk` FOREIGN KEY (`ruleId`) REFERENCES `automationRules`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `campaignDeliveries` ADD CONSTRAINT `campaignDeliveries_campaignId_campaigns_id_fk` FOREIGN KEY (`campaignId`) REFERENCES `campaigns`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `campaignDeliveries` ADD CONSTRAINT `campaignDeliveries_clientId_clients_id_fk` FOREIGN KEY (`clientId`) REFERENCES `clients`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `campaigns` ADD CONSTRAINT `campaigns_tagId_clientTags_id_fk` FOREIGN KEY (`tagId`) REFERENCES `clientTags`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `estimateDraftSuggestions` ADD CONSTRAINT `estimateDraftSuggestions_estimateId_estimates_id_fk` FOREIGN KEY (`estimateId`) REFERENCES `estimates`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `estimateDraftSuggestions` ADD CONSTRAINT `estimateDraftSuggestions_serviceRequestId_serviceRequests_id_fk` FOREIGN KEY (`serviceRequestId`) REFERENCES `serviceRequests`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `instantQuotes` ADD CONSTRAINT `instantQuotes_flowId_instantQuoteFlows_id_fk` FOREIGN KEY (`flowId`) REFERENCES `instantQuoteFlows`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `instantQuotes` ADD CONSTRAINT `instantQuotes_leadId_leads_id_fk` FOREIGN KEY (`leadId`) REFERENCES `leads`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `instantQuotes` ADD CONSTRAINT `instantQuotes_estimateId_estimates_id_fk` FOREIGN KEY (`estimateId`) REFERENCES `estimates`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `measurements` ADD CONSTRAINT `measurements_estimateId_estimates_id_fk` FOREIGN KEY (`estimateId`) REFERENCES `estimates`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `measurements` ADD CONSTRAINT `measurements_serviceRequestId_serviceRequests_id_fk` FOREIGN KEY (`serviceRequestId`) REFERENCES `serviceRequests`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX `automationRules_businessId_idx` ON `automationRules` (`businessId`);--> statement-breakpoint
CREATE INDEX `automationRuns_businessId_idx` ON `automationRuns` (`businessId`);--> statement-breakpoint
CREATE INDEX `businessFeatureFlags_businessId_idx` ON `businessFeatureFlags` (`businessId`);--> statement-breakpoint
CREATE INDEX `campaignDeliveries_businessId_idx` ON `campaignDeliveries` (`businessId`);--> statement-breakpoint
CREATE INDEX `campaigns_businessId_idx` ON `campaigns` (`businessId`);--> statement-breakpoint
CREATE INDEX `estimateDraftSuggestions_businessId_idx` ON `estimateDraftSuggestions` (`businessId`);--> statement-breakpoint
CREATE INDEX `instantQuoteFlows_businessId_idx` ON `instantQuoteFlows` (`businessId`);--> statement-breakpoint
CREATE INDEX `instantQuotes_businessId_idx` ON `instantQuotes` (`businessId`);--> statement-breakpoint
CREATE INDEX `measurements_businessId_idx` ON `measurements` (`businessId`);