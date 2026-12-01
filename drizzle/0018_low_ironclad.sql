CREATE TABLE `bidOpportunities` (
	`id` int AUTO_INCREMENT NOT NULL,
	`businessId` int NOT NULL,
	`sourceId` int,
	`title` varchar(255) NOT NULL,
	`agency` varchar(255) NOT NULL,
	`location` varchar(255) NOT NULL,
	`state` varchar(10) NOT NULL,
	`serviceArea` json,
	`description` text,
	`naicsCode` varchar(10),
	`setAside` varchar(255),
	`primeOrSub` enum('prime','sub') NOT NULL DEFAULT 'prime',
	`gcName` varchar(255),
	`bidDueAt` timestamp NOT NULL,
	`postedAt` timestamp,
	`estimatedValue` int,
	`bondingRequired` boolean NOT NULL DEFAULT false,
	`licenseRequired` varchar(255),
	`url` text,
	`status` enum('new','screened_in','screened_out','bid','won','lost','expired') NOT NULL DEFAULT 'new',
	`screeningNotes` text,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `bidOpportunities_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `bidPullRuns` (
	`id` int AUTO_INCREMENT NOT NULL,
	`businessId` int NOT NULL,
	`sourceId` int NOT NULL,
	`pulledAt` timestamp NOT NULL DEFAULT (now()),
	`status` enum('ok','skipped','error') NOT NULL DEFAULT 'skipped',
	`inserted` int NOT NULL DEFAULT 0,
	`duplicates` int NOT NULL DEFAULT 0,
	`screenedIn` int NOT NULL DEFAULT 0,
	`screenedOut` int NOT NULL DEFAULT 0,
	`note` text,
	CONSTRAINT `bidPullRuns_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `bidSources` (
	`id` int AUTO_INCREMENT NOT NULL,
	`businessId` int NOT NULL,
	`name` varchar(255) NOT NULL,
	`kind` enum('sam_gov','state','local','gc','manual') NOT NULL,
	`baseUrl` text,
	`apiKeyConfigured` boolean NOT NULL DEFAULT false,
	`enabled` boolean NOT NULL DEFAULT true,
	`lastPulledAt` timestamp,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `bidSources_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `businessBidProfile` (
	`id` int AUTO_INCREMENT NOT NULL,
	`businessId` int NOT NULL,
	`licenseTypes` json,
	`bondingCapacity` int,
	`bondingSingleLimit` int,
	`serviceStates` json,
	`serviceRadiusMiles` int,
	`keywords` json,
	`excludedKeywords` json,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `businessBidProfile_id` PRIMARY KEY(`id`),
	CONSTRAINT `businessBidProfile_business_unique` UNIQUE(`businessId`)
);
--> statement-breakpoint
ALTER TABLE `bidOpportunities` ADD CONSTRAINT `bidOpportunities_sourceId_bidSources_id_fk` FOREIGN KEY (`sourceId`) REFERENCES `bidSources`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `bidPullRuns` ADD CONSTRAINT `bidPullRuns_sourceId_bidSources_id_fk` FOREIGN KEY (`sourceId`) REFERENCES `bidSources`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX `bidOpportunities_businessId_idx` ON `bidOpportunities` (`businessId`);--> statement-breakpoint
CREATE INDEX `bidPullRuns_businessId_idx` ON `bidPullRuns` (`businessId`);--> statement-breakpoint
CREATE INDEX `bidSources_businessId_idx` ON `bidSources` (`businessId`);--> statement-breakpoint
CREATE INDEX `businessBidProfile_businessId_idx` ON `businessBidProfile` (`businessId`);