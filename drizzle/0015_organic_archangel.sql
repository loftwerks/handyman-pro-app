CREATE TABLE `integrationSettings` (
	`id` int AUTO_INCREMENT NOT NULL,
	`integration` varchar(50) NOT NULL,
	`enabled` boolean NOT NULL DEFAULT true,
	`senderName` varchar(255),
	`senderEmail` varchar(320),
	`senderPhone` varchar(20),
	`reminderLeadHours` int,
	`configJson` json,
	`lastTestAt` timestamp,
	`lastTestStatus` varchar(20),
	`lastTestError` text,
	`liveVerifiedAt` timestamp,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `integrationSettings_id` PRIMARY KEY(`id`),
	CONSTRAINT `integrationSettings_integration_unique` UNIQUE(`integration`)
);
--> statement-breakpoint
CREATE TABLE `integrationSyncState` (
	`id` int AUTO_INCREMENT NOT NULL,
	`integration` varchar(50) NOT NULL,
	`entityType` varchar(50) NOT NULL,
	`entityId` int NOT NULL,
	`providerId` varchar(100),
	`status` enum('pending','synced','failed') NOT NULL DEFAULT 'pending',
	`lastError` text,
	`attempts` int NOT NULL DEFAULT 0,
	`lastSyncedAt` timestamp,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `integrationSyncState_id` PRIMARY KEY(`id`),
	CONSTRAINT `integrationSyncState_unique` UNIQUE(`integration`,`entityType`,`entityId`)
);
--> statement-breakpoint
CREATE TABLE `integrationTokens` (
	`id` int AUTO_INCREMENT NOT NULL,
	`integration` varchar(50) NOT NULL,
	`accessToken` text NOT NULL,
	`refreshToken` text,
	`tokenType` varchar(50),
	`expiresAt` timestamp,
	`scope` text,
	`realmId` varchar(100),
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `integrationTokens_id` PRIMARY KEY(`id`),
	CONSTRAINT `integrationTokens_integration_unique` UNIQUE(`integration`)
);
--> statement-breakpoint
CREATE TABLE `messageDeliveries` (
	`id` int AUTO_INCREMENT NOT NULL,
	`channel` enum('email','sms') NOT NULL,
	`direction` enum('outbound','inbound') NOT NULL DEFAULT 'outbound',
	`clientId` int,
	`relatedType` varchar(50),
	`relatedId` int,
	`provider` varchar(50) NOT NULL,
	`providerMessageId` varchar(100),
	`status` enum('queued','sent','delivered','failed') NOT NULL DEFAULT 'queued',
	`recipient` varchar(320),
	`subject` varchar(255),
	`body` text NOT NULL,
	`error` text,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `messageDeliveries_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
ALTER TABLE `messageDeliveries` ADD CONSTRAINT `messageDeliveries_clientId_clients_id_fk` FOREIGN KEY (`clientId`) REFERENCES `clients`(`id`) ON DELETE cascade ON UPDATE no action;