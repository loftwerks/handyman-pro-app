CREATE TABLE `reviewResponses` (
	`id` int AUTO_INCREMENT NOT NULL,
	`businessId` int NOT NULL,
	`reviewId` int NOT NULL,
	`clientId` int NOT NULL,
	`serviceRequestId` int,
	`body` text NOT NULL,
	`status` enum('draft','approved','sent','declined') NOT NULL DEFAULT 'draft',
	`approvedByUserId` int,
	`approvedAt` timestamp,
	`sentAt` timestamp,
	`providerMessageId` varchar(100),
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `reviewResponses_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `socialPosts` (
	`id` int AUTO_INCREMENT NOT NULL,
	`businessId` int NOT NULL,
	`jobId` int NOT NULL,
	`photoKeys` json,
	`body` text NOT NULL,
	`platforms` json,
	`status` enum('draft','scheduled','approved','posted','declined') NOT NULL DEFAULT 'draft',
	`scheduledFor` timestamp,
	`approvedByUserId` int,
	`approvedAt` timestamp,
	`postedAt` timestamp,
	`providerPostId` varchar(255),
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `socialPosts_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
ALTER TABLE `leads` MODIFY COLUMN `source` enum('booking','portal','manual','instant_quote','phone','bid') NOT NULL;--> statement-breakpoint
ALTER TABLE `leads` MODIFY COLUMN `status` enum('new','contacted','quoted','bid','contract','won','completed','lost') NOT NULL DEFAULT 'new';--> statement-breakpoint
ALTER TABLE `leads` ADD `bidOpportunityId` int;--> statement-breakpoint
ALTER TABLE `reviewResponses` ADD CONSTRAINT `reviewResponses_reviewId_clientReviews_id_fk` FOREIGN KEY (`reviewId`) REFERENCES `clientReviews`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `reviewResponses` ADD CONSTRAINT `reviewResponses_clientId_clients_id_fk` FOREIGN KEY (`clientId`) REFERENCES `clients`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `reviewResponses` ADD CONSTRAINT `reviewResponses_serviceRequestId_serviceRequests_id_fk` FOREIGN KEY (`serviceRequestId`) REFERENCES `serviceRequests`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `socialPosts` ADD CONSTRAINT `socialPosts_jobId_serviceRequests_id_fk` FOREIGN KEY (`jobId`) REFERENCES `serviceRequests`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX `reviewResponses_businessId_idx` ON `reviewResponses` (`businessId`);--> statement-breakpoint
CREATE INDEX `reviewResponses_review_idx` ON `reviewResponses` (`reviewId`);--> statement-breakpoint
CREATE INDEX `reviewResponses_status_idx` ON `reviewResponses` (`status`);--> statement-breakpoint
CREATE INDEX `socialPosts_businessId_idx` ON `socialPosts` (`businessId`);--> statement-breakpoint
CREATE INDEX `socialPosts_job_idx` ON `socialPosts` (`jobId`);--> statement-breakpoint
CREATE INDEX `socialPosts_status_idx` ON `socialPosts` (`status`);--> statement-breakpoint
ALTER TABLE `leads` ADD CONSTRAINT `leads_bidOpportunityId_bidOpportunities_id_fk` FOREIGN KEY (`bidOpportunityId`) REFERENCES `bidOpportunities`(`id`) ON DELETE no action ON UPDATE no action;