CREATE TABLE `counters` (
	`name` varchar(64) NOT NULL,
	`value` int NOT NULL DEFAULT 0,
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `counters_name` PRIMARY KEY(`name`)
);
--> statement-breakpoint
CREATE TABLE `estimateTemplates` (
	`id` int AUTO_INCREMENT NOT NULL,
	`name` varchar(255) NOT NULL,
	`category` varchar(100),
	`categoryId` int,
	`lineItems` json,
	`taxRate` decimal(5,2) NOT NULL DEFAULT '0.00',
	`terms` text,
	`customerNotes` text,
	`propertyType` enum('residential','commercial') NOT NULL DEFAULT 'residential',
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `estimateTemplates_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `estimates` (
	`id` int AUTO_INCREMENT NOT NULL,
	`estimateNumber` varchar(50) NOT NULL,
	`clientId` int NOT NULL,
	`categoryId` int,
	`title` varchar(255) NOT NULL,
	`propertyAddress` text,
	`propertyType` enum('residential','commercial') NOT NULL DEFAULT 'residential',
	`poNumber` varchar(100),
	`billingContact` varchar(255),
	`lineItems` json,
	`subtotal` decimal(10,2) NOT NULL,
	`discountAmount` decimal(10,2) NOT NULL DEFAULT '0.00',
	`taxRate` decimal(5,2) NOT NULL DEFAULT '0.00',
	`taxAmount` decimal(10,2) NOT NULL DEFAULT '0.00',
	`depositAmount` decimal(10,2) NOT NULL DEFAULT '0.00',
	`total` decimal(10,2) NOT NULL,
	`status` enum('draft','sent','viewed','approved','declined','expired','converted') NOT NULL DEFAULT 'draft',
	`expiryDate` timestamp,
	`terms` text,
	`internalNotes` text,
	`customerNotes` text,
	`sentAt` timestamp,
	`viewedAt` timestamp,
	`respondedAt` timestamp,
	`convertedServiceRequestId` int,
	`deliveryStatus` varchar(50),
	`deliveryNote` text,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `estimates_id` PRIMARY KEY(`id`),
	CONSTRAINT `estimates_estimateNumber_unique` UNIQUE(`estimateNumber`)
);
--> statement-breakpoint
ALTER TABLE `estimates` ADD CONSTRAINT `estimates_clientId_clients_id_fk` FOREIGN KEY (`clientId`) REFERENCES `clients`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `estimates` ADD CONSTRAINT `estimates_convertedServiceRequestId_serviceRequests_id_fk` FOREIGN KEY (`convertedServiceRequestId`) REFERENCES `serviceRequests`(`id`) ON DELETE no action ON UPDATE no action;