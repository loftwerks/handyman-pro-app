CREATE TABLE `jobChecklistItems` (
	`id` int AUTO_INCREMENT NOT NULL,
	`jobId` int NOT NULL,
	`label` varchar(255) NOT NULL,
	`required` boolean NOT NULL DEFAULT false,
	`done` boolean NOT NULL DEFAULT false,
	`doneBy` int,
	`doneAt` timestamp,
	`sortOrder` int NOT NULL DEFAULT 0,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `jobChecklistItems_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `jobPhotos` (
	`id` int AUTO_INCREMENT NOT NULL,
	`jobId` int NOT NULL,
	`storageKey` varchar(255) NOT NULL,
	`url` text NOT NULL,
	`caption` text,
	`stage` enum('before','during','after') NOT NULL,
	`uploadedBy` int NOT NULL,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `jobPhotos_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `jobSignatures` (
	`id` int AUTO_INCREMENT NOT NULL,
	`jobId` int NOT NULL,
	`signerName` varchar(255) NOT NULL,
	`signatureData` text NOT NULL,
	`signedAt` timestamp NOT NULL DEFAULT (now()),
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `jobSignatures_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `jobTimeEntries` (
	`id` int AUTO_INCREMENT NOT NULL,
	`jobId` int NOT NULL,
	`technicianId` int,
	`type` enum('clock_in','pause','resume','clock_out') NOT NULL,
	`at` timestamp NOT NULL,
	`note` text,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `jobTimeEntries_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
ALTER TABLE `serviceRequests` ADD `materialsUsed` text;--> statement-breakpoint
ALTER TABLE `jobChecklistItems` ADD CONSTRAINT `jobChecklistItems_jobId_serviceRequests_id_fk` FOREIGN KEY (`jobId`) REFERENCES `serviceRequests`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `jobPhotos` ADD CONSTRAINT `jobPhotos_jobId_serviceRequests_id_fk` FOREIGN KEY (`jobId`) REFERENCES `serviceRequests`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `jobSignatures` ADD CONSTRAINT `jobSignatures_jobId_serviceRequests_id_fk` FOREIGN KEY (`jobId`) REFERENCES `serviceRequests`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `jobTimeEntries` ADD CONSTRAINT `jobTimeEntries_jobId_serviceRequests_id_fk` FOREIGN KEY (`jobId`) REFERENCES `serviceRequests`(`id`) ON DELETE no action ON UPDATE no action;