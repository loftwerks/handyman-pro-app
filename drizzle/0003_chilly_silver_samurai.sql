CREATE TABLE `recurringServiceInstances` (
	`id` int AUTO_INCREMENT NOT NULL,
	`recurringServiceId` int NOT NULL,
	`serviceRequestId` int,
	`scheduledDate` timestamp NOT NULL,
	`status` enum('pending','scheduled','completed','skipped','cancelled') NOT NULL DEFAULT 'pending',
	`completedAt` timestamp,
	`notes` text,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `recurringServiceInstances_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `recurringServices` (
	`id` int AUTO_INCREMENT NOT NULL,
	`clientId` int NOT NULL,
	`categoryId` int,
	`title` varchar(255) NOT NULL,
	`description` text,
	`frequency` enum('weekly','biweekly','monthly','quarterly','semiannually','annually') NOT NULL,
	`dayOfWeek` int,
	`dayOfMonth` int,
	`monthOfYear` int,
	`estimatedCost` decimal(10,2),
	`address` text,
	`notes` text,
	`status` enum('active','paused','completed','cancelled') NOT NULL DEFAULT 'active',
	`startDate` timestamp NOT NULL,
	`endDate` timestamp,
	`lastServiceDate` timestamp,
	`nextServiceDate` timestamp,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `recurringServices_id` PRIMARY KEY(`id`)
);
