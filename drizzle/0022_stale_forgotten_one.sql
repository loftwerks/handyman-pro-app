CREATE TABLE `documentTemplates` (
	`id` int AUTO_INCREMENT NOT NULL,
	`businessId` int NOT NULL,
	`kind` enum('contract','change_order','pay_app','material_order') NOT NULL,
	`name` varchar(255) NOT NULL,
	`bodyTemplate` text NOT NULL,
	`isDefault` boolean NOT NULL DEFAULT false,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `documentTemplates_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `jobDocuments` (
	`id` int AUTO_INCREMENT NOT NULL,
	`businessId` int NOT NULL,
	`jobId` int NOT NULL,
	`kind` enum('contract','change_order','pay_app','material_order') NOT NULL,
	`title` varchar(255) NOT NULL,
	`content` json,
	`status` enum('draft','approved','sent','signed','void') NOT NULL DEFAULT 'draft',
	`version` int NOT NULL DEFAULT 1,
	`supersedesId` int,
	`createdByUserId` int,
	`approvedByUserId` int,
	`approvedAt` timestamp,
	`sentAt` timestamp,
	`signedAt` timestamp,
	`signedByName` varchar(255),
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `jobDocuments_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `nightlyDigests` (
	`id` int AUTO_INCREMENT NOT NULL,
	`businessId` int NOT NULL,
	`date` varchar(10) NOT NULL,
	`digest` json,
	`generatedAt` timestamp NOT NULL DEFAULT (now()),
	`generatedByUserId` int,
	CONSTRAINT `nightlyDigests_id` PRIMARY KEY(`id`),
	CONSTRAINT `nightlyDigests_business_date_unique` UNIQUE(`businessId`,`date`)
);
--> statement-breakpoint
ALTER TABLE `jobDocuments` ADD CONSTRAINT `jobDocuments_jobId_serviceRequests_id_fk` FOREIGN KEY (`jobId`) REFERENCES `serviceRequests`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `jobDocuments` ADD CONSTRAINT `jobDocuments_supersedesId_jobDocuments_id_fk` FOREIGN KEY (`supersedesId`) REFERENCES `jobDocuments`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX `documentTemplates_businessId_idx` ON `documentTemplates` (`businessId`);--> statement-breakpoint
CREATE INDEX `documentTemplates_kind_idx` ON `documentTemplates` (`kind`);--> statement-breakpoint
CREATE INDEX `jobDocuments_businessId_idx` ON `jobDocuments` (`businessId`);--> statement-breakpoint
CREATE INDEX `jobDocuments_job_idx` ON `jobDocuments` (`jobId`);--> statement-breakpoint
CREATE INDEX `jobDocuments_status_idx` ON `jobDocuments` (`status`);--> statement-breakpoint
CREATE INDEX `nightlyDigests_businessId_idx` ON `nightlyDigests` (`businessId`);