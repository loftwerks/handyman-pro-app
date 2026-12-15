CREATE TABLE `auditLog` (
	`id` int AUTO_INCREMENT NOT NULL,
	`businessId` int,
	`actorUserId` int,
	`action` varchar(100) NOT NULL,
	`entityType` varchar(50),
	`entityId` int,
	`details` json,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `auditLog_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `businesses` (
	`id` int AUTO_INCREMENT NOT NULL,
	`name` varchar(255) NOT NULL,
	`slug` varchar(100) NOT NULL,
	`logo` text,
	`timezone` varchar(50) NOT NULL DEFAULT 'America/New_York',
	`plan` enum('trial','starter','pro') NOT NULL DEFAULT 'trial',
	`status` enum('trialing','active','past_due','suspended','cancelled') NOT NULL DEFAULT 'trialing',
	`trialEndsAt` timestamp,
	`graceEndsAt` timestamp,
	`stripeCustomerId` varchar(100),
	`stripeSubscriptionId` varchar(100),
	`stripePriceId` varchar(100),
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `businesses_id` PRIMARY KEY(`id`),
	CONSTRAINT `businesses_slug_unique` UNIQUE(`slug`)
);
--> statement-breakpoint
CREATE TABLE `invitations` (
	`id` int AUTO_INCREMENT NOT NULL,
	`businessId` int NOT NULL,
	`email` varchar(320) NOT NULL,
	`role` enum('owner','admin','office','technician') NOT NULL DEFAULT 'office',
	`tokenHash` varchar(255) NOT NULL,
	`expiresAt` timestamp NOT NULL,
	`acceptedAt` timestamp,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `invitations_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
INSERT INTO `businesses` (`id`, `name`, `slug`, `timezone`, `plan`, `status`) VALUES (1, 'HandyPro Demo Co.', 'handypro-demo-co', 'America/New_York', 'pro', 'active')
--> statement-breakpoint
ALTER TABLE `clientTags` DROP INDEX `clientTags_name_unique`;
--> statement-breakpoint
ALTER TABLE `estimates` DROP INDEX `estimates_estimateNumber_unique`;
--> statement-breakpoint
ALTER TABLE `integrationSyncState` DROP INDEX `integrationSyncState_unique`;
--> statement-breakpoint
ALTER TABLE `integrationTokens` DROP INDEX `integrationTokens_integration_unique`;
--> statement-breakpoint
ALTER TABLE `invoiceReceipts` DROP INDEX `invoiceReceipts_receiptNumber_unique`;
--> statement-breakpoint
ALTER TABLE `invoices` DROP INDEX `invoices_invoiceNumber_unique`;
--> statement-breakpoint
CREATE TABLE `counters_new` (
	`businessId` int NOT NULL,
	`name` varchar(64) NOT NULL,
	`value` int NOT NULL DEFAULT 0,
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `counters_businessId_name_pk` PRIMARY KEY(`businessId`,`name`)
);
--> statement-breakpoint
INSERT INTO `counters_new` (`businessId`, `name`, `value`, `updatedAt`) SELECT 1, `name`, `value`, `updatedAt` FROM `counters`;
--> statement-breakpoint
DROP TABLE `counters`;
--> statement-breakpoint
RENAME TABLE `counters_new` TO `counters`;
--> statement-breakpoint
ALTER TABLE `users` MODIFY COLUMN `role` enum('user','admin','technician','customer','owner','office','platform_admin') NOT NULL DEFAULT 'user';
--> statement-breakpoint
ALTER TABLE `businessSettings` ADD `businessId` int;
--> statement-breakpoint
ALTER TABLE `clientCommunications` ADD `businessId` int;
--> statement-breakpoint
ALTER TABLE `clientNotes` ADD `businessId` int;
--> statement-breakpoint
ALTER TABLE `clientProperties` ADD `businessId` int;
--> statement-breakpoint
ALTER TABLE `clientReviews` ADD `businessId` int;
--> statement-breakpoint
ALTER TABLE `clientTagLinks` ADD `businessId` int;
--> statement-breakpoint
ALTER TABLE `clientTags` ADD `businessId` int;
--> statement-breakpoint
ALTER TABLE `clients` ADD `businessId` int;
--> statement-breakpoint
ALTER TABLE `estimateTemplates` ADD `businessId` int;
--> statement-breakpoint
ALTER TABLE `estimates` ADD `businessId` int;
--> statement-breakpoint
ALTER TABLE `integrationSettings` ADD `businessId` int;
--> statement-breakpoint
ALTER TABLE `integrationSyncState` ADD `businessId` int;
--> statement-breakpoint
ALTER TABLE `integrationTokens` ADD `businessId` int;
--> statement-breakpoint
ALTER TABLE `invoiceDeliveries` ADD `businessId` int;
--> statement-breakpoint
ALTER TABLE `invoiceReceipts` ADD `businessId` int;
--> statement-breakpoint
ALTER TABLE `invoices` ADD `businessId` int;
--> statement-breakpoint
ALTER TABLE `jobChecklistItems` ADD `businessId` int;
--> statement-breakpoint
ALTER TABLE `jobCostEntries` ADD `businessId` int;
--> statement-breakpoint
ALTER TABLE `jobPhotos` ADD `businessId` int;
--> statement-breakpoint
ALTER TABLE `jobSignatures` ADD `businessId` int;
--> statement-breakpoint
ALTER TABLE `jobTimeEntries` ADD `businessId` int;
--> statement-breakpoint
ALTER TABLE `leads` ADD `businessId` int;
--> statement-breakpoint
ALTER TABLE `messageDeliveries` ADD `businessId` int;
--> statement-breakpoint
ALTER TABLE `notificationPreferences` ADD `businessId` int;
--> statement-breakpoint
ALTER TABLE `notifications` ADD `businessId` int;
--> statement-breakpoint
ALTER TABLE `payments` ADD `businessId` int;
--> statement-breakpoint
ALTER TABLE `portalAccounts` ADD `businessId` int;
--> statement-breakpoint
ALTER TABLE `priceBookItems` ADD `businessId` int;
--> statement-breakpoint
ALTER TABLE `pushTokens` ADD `businessId` int;
--> statement-breakpoint
ALTER TABLE `recurringServiceInstances` ADD `businessId` int;
--> statement-breakpoint
ALTER TABLE `recurringServices` ADD `businessId` int;
--> statement-breakpoint
ALTER TABLE `scheduleSlots` ADD `businessId` int;
--> statement-breakpoint
ALTER TABLE `serviceCategories` ADD `businessId` int;
--> statement-breakpoint
ALTER TABLE `serviceRequests` ADD `businessId` int;
--> statement-breakpoint
ALTER TABLE `stripeWebhookEvents` ADD `businessId` int;
--> statement-breakpoint
ALTER TABLE `technicians` ADD `businessId` int;
--> statement-breakpoint
ALTER TABLE `users` ADD `businessId` int;
--> statement-breakpoint
ALTER TABLE `users` ADD `isActive` boolean DEFAULT true NOT NULL;
--> statement-breakpoint
UPDATE `businessSettings` SET `businessId` = 1;
--> statement-breakpoint
UPDATE `clientCommunications` SET `businessId` = 1;
--> statement-breakpoint
UPDATE `clientNotes` SET `businessId` = 1;
--> statement-breakpoint
UPDATE `clientProperties` SET `businessId` = 1;
--> statement-breakpoint
UPDATE `clientReviews` SET `businessId` = 1;
--> statement-breakpoint
UPDATE `clientTagLinks` SET `businessId` = 1;
--> statement-breakpoint
UPDATE `clientTags` SET `businessId` = 1;
--> statement-breakpoint
UPDATE `clients` SET `businessId` = 1;
--> statement-breakpoint
UPDATE `estimateTemplates` SET `businessId` = 1;
--> statement-breakpoint
UPDATE `estimates` SET `businessId` = 1;
--> statement-breakpoint
UPDATE `integrationSettings` SET `businessId` = 1;
--> statement-breakpoint
UPDATE `integrationSyncState` SET `businessId` = 1;
--> statement-breakpoint
UPDATE `integrationTokens` SET `businessId` = 1;
--> statement-breakpoint
UPDATE `invoiceDeliveries` SET `businessId` = 1;
--> statement-breakpoint
UPDATE `invoiceReceipts` SET `businessId` = 1;
--> statement-breakpoint
UPDATE `invoices` SET `businessId` = 1;
--> statement-breakpoint
UPDATE `jobChecklistItems` SET `businessId` = 1;
--> statement-breakpoint
UPDATE `jobCostEntries` SET `businessId` = 1;
--> statement-breakpoint
UPDATE `jobPhotos` SET `businessId` = 1;
--> statement-breakpoint
UPDATE `jobSignatures` SET `businessId` = 1;
--> statement-breakpoint
UPDATE `jobTimeEntries` SET `businessId` = 1;
--> statement-breakpoint
UPDATE `leads` SET `businessId` = 1;
--> statement-breakpoint
UPDATE `messageDeliveries` SET `businessId` = 1;
--> statement-breakpoint
UPDATE `notificationPreferences` SET `businessId` = 1;
--> statement-breakpoint
UPDATE `notifications` SET `businessId` = 1;
--> statement-breakpoint
UPDATE `payments` SET `businessId` = 1;
--> statement-breakpoint
UPDATE `portalAccounts` SET `businessId` = 1;
--> statement-breakpoint
UPDATE `priceBookItems` SET `businessId` = 1;
--> statement-breakpoint
UPDATE `pushTokens` SET `businessId` = 1;
--> statement-breakpoint
UPDATE `recurringServiceInstances` SET `businessId` = 1;
--> statement-breakpoint
UPDATE `recurringServices` SET `businessId` = 1;
--> statement-breakpoint
UPDATE `scheduleSlots` SET `businessId` = 1;
--> statement-breakpoint
UPDATE `serviceCategories` SET `businessId` = 1;
--> statement-breakpoint
UPDATE `serviceRequests` SET `businessId` = 1;
--> statement-breakpoint
UPDATE `technicians` SET `businessId` = 1;
--> statement-breakpoint
UPDATE `users` SET `businessId` = 1;
--> statement-breakpoint
UPDATE `users` SET `role` = 'owner' WHERE `email` = 'owner@demo.handyman';
--> statement-breakpoint
ALTER TABLE `businessSettings` MODIFY COLUMN `businessId` int NOT NULL;
--> statement-breakpoint
ALTER TABLE `clientCommunications` MODIFY COLUMN `businessId` int NOT NULL;
--> statement-breakpoint
ALTER TABLE `clientNotes` MODIFY COLUMN `businessId` int NOT NULL;
--> statement-breakpoint
ALTER TABLE `clientProperties` MODIFY COLUMN `businessId` int NOT NULL;
--> statement-breakpoint
ALTER TABLE `clientReviews` MODIFY COLUMN `businessId` int NOT NULL;
--> statement-breakpoint
ALTER TABLE `clientTagLinks` MODIFY COLUMN `businessId` int NOT NULL;
--> statement-breakpoint
ALTER TABLE `clientTags` MODIFY COLUMN `businessId` int NOT NULL;
--> statement-breakpoint
ALTER TABLE `clients` MODIFY COLUMN `businessId` int NOT NULL;
--> statement-breakpoint
ALTER TABLE `estimateTemplates` MODIFY COLUMN `businessId` int NOT NULL;
--> statement-breakpoint
ALTER TABLE `estimates` MODIFY COLUMN `businessId` int NOT NULL;
--> statement-breakpoint
ALTER TABLE `integrationSettings` MODIFY COLUMN `businessId` int NOT NULL;
--> statement-breakpoint
ALTER TABLE `integrationSyncState` MODIFY COLUMN `businessId` int NOT NULL;
--> statement-breakpoint
ALTER TABLE `integrationTokens` MODIFY COLUMN `businessId` int NOT NULL;
--> statement-breakpoint
ALTER TABLE `invoiceDeliveries` MODIFY COLUMN `businessId` int NOT NULL;
--> statement-breakpoint
ALTER TABLE `invoiceReceipts` MODIFY COLUMN `businessId` int NOT NULL;
--> statement-breakpoint
ALTER TABLE `invoices` MODIFY COLUMN `businessId` int NOT NULL;
--> statement-breakpoint
ALTER TABLE `jobChecklistItems` MODIFY COLUMN `businessId` int NOT NULL;
--> statement-breakpoint
ALTER TABLE `jobCostEntries` MODIFY COLUMN `businessId` int NOT NULL;
--> statement-breakpoint
ALTER TABLE `jobPhotos` MODIFY COLUMN `businessId` int NOT NULL;
--> statement-breakpoint
ALTER TABLE `jobSignatures` MODIFY COLUMN `businessId` int NOT NULL;
--> statement-breakpoint
ALTER TABLE `jobTimeEntries` MODIFY COLUMN `businessId` int NOT NULL;
--> statement-breakpoint
ALTER TABLE `leads` MODIFY COLUMN `businessId` int NOT NULL;
--> statement-breakpoint
ALTER TABLE `messageDeliveries` MODIFY COLUMN `businessId` int NOT NULL;
--> statement-breakpoint
ALTER TABLE `notificationPreferences` MODIFY COLUMN `businessId` int NOT NULL;
--> statement-breakpoint
ALTER TABLE `notifications` MODIFY COLUMN `businessId` int NOT NULL;
--> statement-breakpoint
ALTER TABLE `payments` MODIFY COLUMN `businessId` int NOT NULL;
--> statement-breakpoint
ALTER TABLE `portalAccounts` MODIFY COLUMN `businessId` int NOT NULL;
--> statement-breakpoint
ALTER TABLE `priceBookItems` MODIFY COLUMN `businessId` int NOT NULL;
--> statement-breakpoint
ALTER TABLE `pushTokens` MODIFY COLUMN `businessId` int NOT NULL;
--> statement-breakpoint
ALTER TABLE `recurringServiceInstances` MODIFY COLUMN `businessId` int NOT NULL;
--> statement-breakpoint
ALTER TABLE `recurringServices` MODIFY COLUMN `businessId` int NOT NULL;
--> statement-breakpoint
ALTER TABLE `scheduleSlots` MODIFY COLUMN `businessId` int NOT NULL;
--> statement-breakpoint
ALTER TABLE `serviceCategories` MODIFY COLUMN `businessId` int NOT NULL;
--> statement-breakpoint
ALTER TABLE `serviceRequests` MODIFY COLUMN `businessId` int NOT NULL;
--> statement-breakpoint
ALTER TABLE `technicians` MODIFY COLUMN `businessId` int NOT NULL;
--> statement-breakpoint
ALTER TABLE `businessSettings` ADD CONSTRAINT `businessSettings_business_unique` UNIQUE(`businessId`);
--> statement-breakpoint
ALTER TABLE `clientTags` ADD CONSTRAINT `clientTags_business_name_unique` UNIQUE(`businessId`,`name`);
--> statement-breakpoint
ALTER TABLE `estimates` ADD CONSTRAINT `estimates_business_number_unique` UNIQUE(`businessId`,`estimateNumber`);
--> statement-breakpoint
ALTER TABLE `integrationSettings` ADD CONSTRAINT `integrationSettings_business_integration_unique` UNIQUE(`businessId`,`integration`);
--> statement-breakpoint
ALTER TABLE `integrationSyncState` ADD CONSTRAINT `integrationSyncState_unique` UNIQUE(`businessId`,`integration`,`entityType`,`entityId`);
--> statement-breakpoint
ALTER TABLE `integrationTokens` ADD CONSTRAINT `integrationTokens_business_integration_unique` UNIQUE(`businessId`,`integration`);
--> statement-breakpoint
ALTER TABLE `invoiceReceipts` ADD CONSTRAINT `invoiceReceipts_business_number_unique` UNIQUE(`businessId`,`receiptNumber`);
--> statement-breakpoint
ALTER TABLE `invoices` ADD CONSTRAINT `invoices_business_number_unique` UNIQUE(`businessId`,`invoiceNumber`);
--> statement-breakpoint
CREATE INDEX `auditLog_businessId_idx` ON `auditLog` (`businessId`);
--> statement-breakpoint
CREATE INDEX `businesses_slug_idx` ON `businesses` (`slug`);
--> statement-breakpoint
CREATE INDEX `invitations_businessId_idx` ON `invitations` (`businessId`);
--> statement-breakpoint
CREATE INDEX `businessSettings_businessId_idx` ON `businessSettings` (`businessId`);
--> statement-breakpoint
CREATE INDEX `clientCommunications_businessId_idx` ON `clientCommunications` (`businessId`);
--> statement-breakpoint
CREATE INDEX `clientNotes_businessId_idx` ON `clientNotes` (`businessId`);
--> statement-breakpoint
CREATE INDEX `clientProperties_businessId_idx` ON `clientProperties` (`businessId`);
--> statement-breakpoint
CREATE INDEX `clientReviews_businessId_idx` ON `clientReviews` (`businessId`);
--> statement-breakpoint
CREATE INDEX `clientTagLinks_businessId_idx` ON `clientTagLinks` (`businessId`);
--> statement-breakpoint
CREATE INDEX `clientTags_businessId_idx` ON `clientTags` (`businessId`);
--> statement-breakpoint
CREATE INDEX `clients_businessId_idx` ON `clients` (`businessId`);
--> statement-breakpoint
CREATE INDEX `counters_businessId_idx` ON `counters` (`businessId`);
--> statement-breakpoint
CREATE INDEX `estimateTemplates_businessId_idx` ON `estimateTemplates` (`businessId`);
--> statement-breakpoint
CREATE INDEX `estimates_businessId_idx` ON `estimates` (`businessId`);
--> statement-breakpoint
CREATE INDEX `integrationSettings_businessId_idx` ON `integrationSettings` (`businessId`);
--> statement-breakpoint
CREATE INDEX `integrationSyncState_businessId_idx` ON `integrationSyncState` (`businessId`);
--> statement-breakpoint
CREATE INDEX `integrationTokens_businessId_idx` ON `integrationTokens` (`businessId`);
--> statement-breakpoint
CREATE INDEX `invoiceDeliveries_businessId_idx` ON `invoiceDeliveries` (`businessId`);
--> statement-breakpoint
CREATE INDEX `invoiceReceipts_businessId_idx` ON `invoiceReceipts` (`businessId`);
--> statement-breakpoint
CREATE INDEX `invoices_businessId_idx` ON `invoices` (`businessId`);
--> statement-breakpoint
CREATE INDEX `jobChecklistItems_businessId_idx` ON `jobChecklistItems` (`businessId`);
--> statement-breakpoint
CREATE INDEX `jobCostEntries_businessId_idx` ON `jobCostEntries` (`businessId`);
--> statement-breakpoint
CREATE INDEX `jobPhotos_businessId_idx` ON `jobPhotos` (`businessId`);
--> statement-breakpoint
CREATE INDEX `jobSignatures_businessId_idx` ON `jobSignatures` (`businessId`);
--> statement-breakpoint
CREATE INDEX `jobTimeEntries_businessId_idx` ON `jobTimeEntries` (`businessId`);
--> statement-breakpoint
CREATE INDEX `leads_businessId_idx` ON `leads` (`businessId`);
--> statement-breakpoint
CREATE INDEX `messageDeliveries_businessId_idx` ON `messageDeliveries` (`businessId`);
--> statement-breakpoint
CREATE INDEX `notificationPreferences_businessId_idx` ON `notificationPreferences` (`businessId`);
--> statement-breakpoint
CREATE INDEX `notifications_businessId_idx` ON `notifications` (`businessId`);
--> statement-breakpoint
CREATE INDEX `payments_businessId_idx` ON `payments` (`businessId`);
--> statement-breakpoint
CREATE INDEX `portalAccounts_businessId_idx` ON `portalAccounts` (`businessId`);
--> statement-breakpoint
CREATE INDEX `priceBookItems_businessId_idx` ON `priceBookItems` (`businessId`);
--> statement-breakpoint
CREATE INDEX `pushTokens_businessId_idx` ON `pushTokens` (`businessId`);
--> statement-breakpoint
CREATE INDEX `recurringServiceInstances_businessId_idx` ON `recurringServiceInstances` (`businessId`);
--> statement-breakpoint
CREATE INDEX `recurringServices_businessId_idx` ON `recurringServices` (`businessId`);
--> statement-breakpoint
CREATE INDEX `scheduleSlots_businessId_idx` ON `scheduleSlots` (`businessId`);
--> statement-breakpoint
CREATE INDEX `serviceCategories_businessId_idx` ON `serviceCategories` (`businessId`);
--> statement-breakpoint
CREATE INDEX `serviceRequests_businessId_idx` ON `serviceRequests` (`businessId`);
--> statement-breakpoint
CREATE INDEX `stripeWebhookEvents_businessId_idx` ON `stripeWebhookEvents` (`businessId`);
--> statement-breakpoint
CREATE INDEX `technicians_businessId_idx` ON `technicians` (`businessId`);
