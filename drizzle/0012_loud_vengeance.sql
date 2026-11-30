CREATE TABLE `clientCommunications` (
	`id` int AUTO_INCREMENT NOT NULL,
	`clientId` int NOT NULL,
	`channel` enum('email','sms','push','portal','phone') NOT NULL,
	`direction` enum('outbound','inbound') NOT NULL,
	`subject` varchar(255),
	`body` text NOT NULL,
	`relatedType` varchar(50),
	`relatedId` int,
	`status` enum('queued','sent','delivered','failed') NOT NULL DEFAULT 'queued',
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `clientCommunications_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `clientNotes` (
	`id` int AUTO_INCREMENT NOT NULL,
	`clientId` int NOT NULL,
	`authorUserId` int,
	`body` text NOT NULL,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `clientNotes_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `clientProperties` (
	`id` int AUTO_INCREMENT NOT NULL,
	`clientId` int NOT NULL,
	`label` varchar(255) NOT NULL,
	`address` text,
	`city` varchar(100),
	`state` varchar(50),
	`zipCode` varchar(20),
	`propertyType` varchar(100),
	`isPrimary` boolean NOT NULL DEFAULT false,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `clientProperties_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `clientReviews` (
	`id` int AUTO_INCREMENT NOT NULL,
	`clientId` int NOT NULL,
	`serviceRequestId` int NOT NULL,
	`rating` int NOT NULL,
	`feedback` text,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `clientReviews_id` PRIMARY KEY(`id`),
	CONSTRAINT `clientReviews_job_unique` UNIQUE(`serviceRequestId`)
);
--> statement-breakpoint
CREATE TABLE `clientTagLinks` (
	`id` int AUTO_INCREMENT NOT NULL,
	`clientId` int NOT NULL,
	`tagId` int NOT NULL,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `clientTagLinks_id` PRIMARY KEY(`id`),
	CONSTRAINT `clientTagLinks_client_tag_unique` UNIQUE(`clientId`,`tagId`)
);
--> statement-breakpoint
CREATE TABLE `clientTags` (
	`id` int AUTO_INCREMENT NOT NULL,
	`name` varchar(100) NOT NULL,
	`color` varchar(20),
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `clientTags_id` PRIMARY KEY(`id`),
	CONSTRAINT `clientTags_name_unique` UNIQUE(`name`)
);
--> statement-breakpoint
CREATE TABLE `leads` (
	`id` int AUTO_INCREMENT NOT NULL,
	`source` enum('booking','portal','manual') NOT NULL,
	`name` varchar(255) NOT NULL,
	`email` varchar(320),
	`phone` varchar(20),
	`serviceCategoryId` int,
	`message` text,
	`preferredDate` timestamp,
	`preferredTimeWindow` varchar(50),
	`status` enum('new','contacted','quoted','won','lost') NOT NULL DEFAULT 'new',
	`clientId` int,
	`serviceRequestId` int,
	`estimateId` int,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `leads_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
ALTER TABLE `clients` ADD `segment` varchar(50);--> statement-breakpoint
ALTER TABLE `clientCommunications` ADD CONSTRAINT `clientCommunications_clientId_clients_id_fk` FOREIGN KEY (`clientId`) REFERENCES `clients`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `clientNotes` ADD CONSTRAINT `clientNotes_clientId_clients_id_fk` FOREIGN KEY (`clientId`) REFERENCES `clients`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `clientProperties` ADD CONSTRAINT `clientProperties_clientId_clients_id_fk` FOREIGN KEY (`clientId`) REFERENCES `clients`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `clientReviews` ADD CONSTRAINT `clientReviews_clientId_clients_id_fk` FOREIGN KEY (`clientId`) REFERENCES `clients`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `clientReviews` ADD CONSTRAINT `clientReviews_serviceRequestId_serviceRequests_id_fk` FOREIGN KEY (`serviceRequestId`) REFERENCES `serviceRequests`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `clientTagLinks` ADD CONSTRAINT `clientTagLinks_clientId_clients_id_fk` FOREIGN KEY (`clientId`) REFERENCES `clients`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `clientTagLinks` ADD CONSTRAINT `clientTagLinks_tagId_clientTags_id_fk` FOREIGN KEY (`tagId`) REFERENCES `clientTags`(`id`) ON DELETE no action ON UPDATE no action;