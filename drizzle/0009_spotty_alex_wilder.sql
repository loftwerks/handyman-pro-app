CREATE TABLE `invoiceDeliveries` (
	`id` int AUTO_INCREMENT NOT NULL,
	`invoiceId` int NOT NULL,
	`channel` enum('email') NOT NULL DEFAULT 'email',
	`type` enum('invoice','reminder','receipt') NOT NULL DEFAULT 'invoice',
	`status` enum('queued','sent','failed') NOT NULL DEFAULT 'queued',
	`recipient` varchar(320),
	`subject` varchar(255),
	`note` text,
	`error` text,
	`pdfReference` varchar(100),
	`sentAt` timestamp,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `invoiceDeliveries_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `invoiceReceipts` (
	`id` int AUTO_INCREMENT NOT NULL,
	`receiptNumber` varchar(50) NOT NULL,
	`invoiceId` int NOT NULL,
	`paymentId` int NOT NULL,
	`clientId` int NOT NULL,
	`amount` decimal(10,2) NOT NULL,
	`method` varchar(50) NOT NULL,
	`issuedAt` timestamp NOT NULL DEFAULT (now()),
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `invoiceReceipts_id` PRIMARY KEY(`id`),
	CONSTRAINT `invoiceReceipts_receiptNumber_unique` UNIQUE(`receiptNumber`),
	CONSTRAINT `invoiceReceipts_paymentId_unique` UNIQUE(`paymentId`)
);
--> statement-breakpoint
ALTER TABLE `businessSettings` ADD `overdueReminderDays` int DEFAULT 7 NOT NULL;