CREATE TABLE `callDetails` (
	`id` int AUTO_INCREMENT NOT NULL,
	`businessId` int NOT NULL,
	`callId` int NOT NULL,
	`fieldKey` varchar(100) NOT NULL,
	`fieldValue` text NOT NULL,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `callDetails_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `callerProfiles` (
	`id` int AUTO_INCREMENT NOT NULL,
	`businessId` int NOT NULL,
	`phoneNumber` varchar(20) NOT NULL,
	`displayName` varchar(255) NOT NULL,
	`clientId` int,
	`callCount` int NOT NULL DEFAULT 0,
	`lastCalledAt` timestamp,
	`notes` text,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `callerProfiles_id` PRIMARY KEY(`id`),
	CONSTRAINT `callerProfiles_business_phone_unique` UNIQUE(`businessId`,`phoneNumber`)
);
--> statement-breakpoint
CREATE TABLE `outboundMessages` (
	`id` int AUTO_INCREMENT NOT NULL,
	`businessId` int NOT NULL,
	`kind` enum('appointment_reminder','estimate_followup','review_request','past_customer_checkin','other') NOT NULL,
	`clientId` int,
	`leadId` int,
	`estimateId` int,
	`invoiceId` int,
	`serviceRequestId` int,
	`channel` enum('sms','email') NOT NULL,
	`recipientAddress` varchar(320) NOT NULL,
	`subject` varchar(255),
	`body` text NOT NULL,
	`status` enum('draft','pending_approval','approved','sent','declined','failed','not_configured') NOT NULL DEFAULT 'draft',
	`approvedByUserId` int,
	`approvedAt` timestamp,
	`sentAt` timestamp,
	`providerMessageId` varchar(100),
	`failureReason` text,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `outboundMessages_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `phoneCalls` (
	`id` int AUTO_INCREMENT NOT NULL,
	`businessId` int NOT NULL,
	`callerNumber` varchar(20) NOT NULL,
	`callerName` varchar(255),
	`direction` enum('inbound','outbound') NOT NULL DEFAULT 'inbound',
	`classification` enum('new_lead','customer','emergency','vendor','other','unknown') NOT NULL DEFAULT 'unknown',
	`clientId` int,
	`leadId` int,
	`providerCallSid` varchar(64),
	`startedAt` timestamp NOT NULL DEFAULT (now()),
	`durationSeconds` int,
	`transcript` text,
	`summary` text,
	`urgent` boolean NOT NULL DEFAULT false,
	`handledBy` enum('receptionist','staff','missed') NOT NULL DEFAULT 'receptionist',
	`completedAt` timestamp,
	`notes` text,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `phoneCalls_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `receptionistSettings` (
	`id` int AUTO_INCREMENT NOT NULL,
	`businessId` int NOT NULL,
	`greetingName` varchar(255),
	`voicePersona` text,
	`voiceNumber` varchar(20),
	`businessHoursJson` json,
	`afterHoursMessage` text,
	`emergencyKeywords` json,
	`enabled` boolean NOT NULL DEFAULT true,
	`requireApprovalForAutomatedFollowUps` boolean NOT NULL DEFAULT true,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `receptionistSettings_id` PRIMARY KEY(`id`),
	CONSTRAINT `receptionistSettings_business_unique` UNIQUE(`businessId`)
);
--> statement-breakpoint
ALTER TABLE `leads` MODIFY COLUMN `source` enum('booking','portal','manual','instant_quote','phone') NOT NULL;--> statement-breakpoint
ALTER TABLE `callDetails` ADD CONSTRAINT `callDetails_callId_phoneCalls_id_fk` FOREIGN KEY (`callId`) REFERENCES `phoneCalls`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `callerProfiles` ADD CONSTRAINT `callerProfiles_clientId_clients_id_fk` FOREIGN KEY (`clientId`) REFERENCES `clients`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `outboundMessages` ADD CONSTRAINT `outboundMessages_clientId_clients_id_fk` FOREIGN KEY (`clientId`) REFERENCES `clients`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `outboundMessages` ADD CONSTRAINT `outboundMessages_leadId_leads_id_fk` FOREIGN KEY (`leadId`) REFERENCES `leads`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `outboundMessages` ADD CONSTRAINT `outboundMessages_estimateId_estimates_id_fk` FOREIGN KEY (`estimateId`) REFERENCES `estimates`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `outboundMessages` ADD CONSTRAINT `outboundMessages_invoiceId_invoices_id_fk` FOREIGN KEY (`invoiceId`) REFERENCES `invoices`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `outboundMessages` ADD CONSTRAINT `outboundMessages_serviceRequestId_serviceRequests_id_fk` FOREIGN KEY (`serviceRequestId`) REFERENCES `serviceRequests`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `phoneCalls` ADD CONSTRAINT `phoneCalls_clientId_clients_id_fk` FOREIGN KEY (`clientId`) REFERENCES `clients`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `phoneCalls` ADD CONSTRAINT `phoneCalls_leadId_leads_id_fk` FOREIGN KEY (`leadId`) REFERENCES `leads`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX `callDetails_businessId_idx` ON `callDetails` (`businessId`);--> statement-breakpoint
CREATE INDEX `callDetails_callId_idx` ON `callDetails` (`callId`);--> statement-breakpoint
CREATE INDEX `callerProfiles_businessId_idx` ON `callerProfiles` (`businessId`);--> statement-breakpoint
CREATE INDEX `outboundMessages_businessId_idx` ON `outboundMessages` (`businessId`);--> statement-breakpoint
CREATE INDEX `outboundMessages_status_idx` ON `outboundMessages` (`status`);--> statement-breakpoint
CREATE INDEX `outboundMessages_kind_idx` ON `outboundMessages` (`kind`);--> statement-breakpoint
CREATE INDEX `phoneCalls_businessId_idx` ON `phoneCalls` (`businessId`);--> statement-breakpoint
CREATE INDEX `phoneCalls_callerNumber_idx` ON `phoneCalls` (`callerNumber`);--> statement-breakpoint
CREATE INDEX `phoneCalls_providerCallSid_idx` ON `phoneCalls` (`providerCallSid`);--> statement-breakpoint
CREATE INDEX `phoneCalls_clientId_idx` ON `phoneCalls` (`clientId`);--> statement-breakpoint
CREATE INDEX `phoneCalls_leadId_idx` ON `phoneCalls` (`leadId`);--> statement-breakpoint
CREATE INDEX `receptionistSettings_businessId_idx` ON `receptionistSettings` (`businessId`);