CREATE TABLE `bidChecklistItems` (
	`id` int AUTO_INCREMENT NOT NULL,
	`businessId` int NOT NULL,
	`opportunityId` int NOT NULL,
	`category` enum('form','certification','bond','insurance','deadline','other') NOT NULL,
	`title` varchar(255) NOT NULL,
	`detail` text,
	`dueAt` timestamp,
	`status` enum('pending','done','na','blocked') NOT NULL DEFAULT 'pending',
	`sourceDocumentId` int,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `bidChecklistItems_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `bidDocuments` (
	`id` int AUTO_INCREMENT NOT NULL,
	`businessId` int NOT NULL,
	`opportunityId` int,
	`kind` enum('plans','specs','solicitation','company_doc','form','other') NOT NULL,
	`fileName` varchar(255) NOT NULL,
	`mimeType` varchar(100),
	`storageKey` varchar(255) NOT NULL,
	`sizeBytes` int,
	`extractedText` text,
	`pageCount` int,
	`uploadedByUserId` int,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `bidDocuments_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `bidForms` (
	`id` int AUTO_INCREMENT NOT NULL,
	`businessId` int NOT NULL,
	`opportunityId` int NOT NULL,
	`formName` varchar(255) NOT NULL,
	`formKey` varchar(50) NOT NULL,
	`status` enum('draft','ready','submitted') NOT NULL DEFAULT 'draft',
	`fieldValues` json,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `bidForms_id` PRIMARY KEY(`id`),
	CONSTRAINT `bidForms_business_opp_form_unique` UNIQUE(`businessId`,`opportunityId`,`formKey`)
);
--> statement-breakpoint
CREATE TABLE `bidPackets` (
	`id` int AUTO_INCREMENT NOT NULL,
	`businessId` int NOT NULL,
	`opportunityId` int NOT NULL,
	`status` enum('draft','assembled','submitted') NOT NULL DEFAULT 'draft',
	`completeness` json,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `bidPackets_id` PRIMARY KEY(`id`),
	CONSTRAINT `bidPackets_business_opp_unique` UNIQUE(`businessId`,`opportunityId`)
);
--> statement-breakpoint
CREATE TABLE `bidTakeoffs` (
	`id` int AUTO_INCREMENT NOT NULL,
	`businessId` int NOT NULL,
	`opportunityId` int NOT NULL,
	`documentId` int,
	`label` varchar(255) NOT NULL,
	`quantity` decimal(12,2) NOT NULL,
	`unit` enum('ea','lf','sf','sy','cy','hr','lot') NOT NULL,
	`priceBookItemId` int,
	`unitPrice` decimal(10,2),
	`lineTotal` decimal(12,2),
	`notes` text,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `bidTakeoffs_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `companyDocuments` (
	`id` int AUTO_INCREMENT NOT NULL,
	`businessId` int NOT NULL,
	`kind` enum('license','insurance_cert','bond_letter','w9','past_project','reference','other') NOT NULL,
	`title` varchar(255) NOT NULL,
	`fileName` varchar(255),
	`storageKey` varchar(255),
	`expiresAt` timestamp,
	`metadata` json,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `companyDocuments_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `outreachDrafts` (
	`id` int AUTO_INCREMENT NOT NULL,
	`businessId` int NOT NULL,
	`opportunityId` int,
	`kind` enum('sub','supplier') NOT NULL,
	`recipientName` varchar(255),
	`recipientContact` varchar(320),
	`subject` varchar(255) NOT NULL,
	`body` text NOT NULL,
	`status` enum('draft','approved','sent','declined') NOT NULL DEFAULT 'draft',
	`createdByUserId` int,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `outreachDrafts_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
ALTER TABLE `bidChecklistItems` ADD CONSTRAINT `bidChecklistItems_opportunityId_bidOpportunities_id_fk` FOREIGN KEY (`opportunityId`) REFERENCES `bidOpportunities`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `bidChecklistItems` ADD CONSTRAINT `bidChecklistItems_sourceDocumentId_bidDocuments_id_fk` FOREIGN KEY (`sourceDocumentId`) REFERENCES `bidDocuments`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `bidDocuments` ADD CONSTRAINT `bidDocuments_opportunityId_bidOpportunities_id_fk` FOREIGN KEY (`opportunityId`) REFERENCES `bidOpportunities`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `bidForms` ADD CONSTRAINT `bidForms_opportunityId_bidOpportunities_id_fk` FOREIGN KEY (`opportunityId`) REFERENCES `bidOpportunities`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `bidPackets` ADD CONSTRAINT `bidPackets_opportunityId_bidOpportunities_id_fk` FOREIGN KEY (`opportunityId`) REFERENCES `bidOpportunities`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `bidTakeoffs` ADD CONSTRAINT `bidTakeoffs_opportunityId_bidOpportunities_id_fk` FOREIGN KEY (`opportunityId`) REFERENCES `bidOpportunities`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `bidTakeoffs` ADD CONSTRAINT `bidTakeoffs_documentId_bidDocuments_id_fk` FOREIGN KEY (`documentId`) REFERENCES `bidDocuments`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `bidTakeoffs` ADD CONSTRAINT `bidTakeoffs_priceBookItemId_priceBookItems_id_fk` FOREIGN KEY (`priceBookItemId`) REFERENCES `priceBookItems`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `outreachDrafts` ADD CONSTRAINT `outreachDrafts_opportunityId_bidOpportunities_id_fk` FOREIGN KEY (`opportunityId`) REFERENCES `bidOpportunities`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX `bidChecklistItems_businessId_idx` ON `bidChecklistItems` (`businessId`);--> statement-breakpoint
CREATE INDEX `bidChecklistItems_opportunityId_idx` ON `bidChecklistItems` (`opportunityId`);--> statement-breakpoint
CREATE INDEX `bidDocuments_businessId_idx` ON `bidDocuments` (`businessId`);--> statement-breakpoint
CREATE INDEX `bidDocuments_opportunityId_idx` ON `bidDocuments` (`opportunityId`);--> statement-breakpoint
CREATE INDEX `bidForms_businessId_idx` ON `bidForms` (`businessId`);--> statement-breakpoint
CREATE INDEX `bidForms_opportunityId_idx` ON `bidForms` (`opportunityId`);--> statement-breakpoint
CREATE INDEX `bidPackets_businessId_idx` ON `bidPackets` (`businessId`);--> statement-breakpoint
CREATE INDEX `bidTakeoffs_businessId_idx` ON `bidTakeoffs` (`businessId`);--> statement-breakpoint
CREATE INDEX `bidTakeoffs_opportunityId_idx` ON `bidTakeoffs` (`opportunityId`);--> statement-breakpoint
CREATE INDEX `companyDocuments_businessId_idx` ON `companyDocuments` (`businessId`);--> statement-breakpoint
CREATE INDEX `companyDocuments_kind_idx` ON `companyDocuments` (`kind`);--> statement-breakpoint
CREATE INDEX `outreachDrafts_businessId_idx` ON `outreachDrafts` (`businessId`);--> statement-breakpoint
CREATE INDEX `outreachDrafts_opportunityId_idx` ON `outreachDrafts` (`opportunityId`);