CREATE TABLE `notificationPreferences` (
	`id` int AUTO_INCREMENT NOT NULL,
	`recipientType` enum('technician','client','admin') NOT NULL,
	`recipientId` int NOT NULL,
	`jobAssignments` boolean NOT NULL DEFAULT true,
	`appointmentReminders` boolean NOT NULL DEFAULT true,
	`paymentConfirmations` boolean NOT NULL DEFAULT true,
	`statusUpdates` boolean NOT NULL DEFAULT true,
	`reminderHoursBefore` int NOT NULL DEFAULT 24,
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `notificationPreferences_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `notifications` (
	`id` int AUTO_INCREMENT NOT NULL,
	`recipientType` enum('technician','client','admin') NOT NULL,
	`recipientId` int NOT NULL,
	`type` enum('job_assignment','appointment_reminder','payment_confirmation','status_update','general') NOT NULL,
	`title` varchar(255) NOT NULL,
	`message` text NOT NULL,
	`relatedEntityType` varchar(50),
	`relatedEntityId` int,
	`isRead` boolean NOT NULL DEFAULT false,
	`readAt` timestamp,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `notifications_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `pushTokens` (
	`id` int AUTO_INCREMENT NOT NULL,
	`recipientType` enum('technician','client','admin') NOT NULL,
	`recipientId` int NOT NULL,
	`token` varchar(500) NOT NULL,
	`platform` enum('ios','android','web') NOT NULL,
	`isActive` boolean NOT NULL DEFAULT true,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `pushTokens_id` PRIMARY KEY(`id`)
);
