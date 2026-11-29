CREATE TABLE `portalAccounts` (
	`id` int AUTO_INCREMENT NOT NULL,
	`clientId` int NOT NULL,
	`email` varchar(320) NOT NULL,
	`passwordHash` varchar(255) NOT NULL,
	`resetTokenHash` varchar(255),
	`resetExpiresAt` timestamp,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `portalAccounts_id` PRIMARY KEY(`id`),
	CONSTRAINT `portalAccounts_clientId_unique` UNIQUE(`clientId`),
	CONSTRAINT `portalAccounts_email_unique` UNIQUE(`email`)
);
--> statement-breakpoint
ALTER TABLE `portalAccounts` ADD CONSTRAINT `portalAccounts_clientId_clients_id_fk` FOREIGN KEY (`clientId`) REFERENCES `clients`(`id`) ON DELETE no action ON UPDATE no action;