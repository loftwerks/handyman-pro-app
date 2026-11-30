CREATE TABLE `jobCostEntries` (
	`id` int AUTO_INCREMENT NOT NULL,
	`jobId` int NOT NULL,
	`kind` enum('labour','material','other') NOT NULL,
	`description` varchar(255) NOT NULL,
	`quantity` decimal(10,2) NOT NULL DEFAULT '1.00',
	`unitCost` decimal(10,2) NOT NULL,
	`totalCost` decimal(10,2) NOT NULL,
	`technicianId` int,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `jobCostEntries_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `priceBookItems` (
	`id` int AUTO_INCREMENT NOT NULL,
	`type` enum('service','material') NOT NULL,
	`name` varchar(255) NOT NULL,
	`description` text,
	`unit` varchar(50) NOT NULL DEFAULT 'each',
	`unitPrice` decimal(10,2) NOT NULL,
	`labourRate` decimal(8,2),
	`markupPercent` decimal(5,2),
	`category` varchar(100),
	`active` boolean NOT NULL DEFAULT true,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `priceBookItems_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
ALTER TABLE `businessSettings` ADD `defaultLabourRate` decimal(8,2);--> statement-breakpoint
ALTER TABLE `jobCostEntries` ADD CONSTRAINT `jobCostEntries_jobId_serviceRequests_id_fk` FOREIGN KEY (`jobId`) REFERENCES `serviceRequests`(`id`) ON DELETE no action ON UPDATE no action;