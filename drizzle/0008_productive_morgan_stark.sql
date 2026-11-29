CREATE TABLE `stripeWebhookEvents` (
	`id` int AUTO_INCREMENT NOT NULL,
	`eventId` varchar(255) NOT NULL,
	`eventType` varchar(100) NOT NULL,
	`processedAt` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `stripeWebhookEvents_id` PRIMARY KEY(`id`),
	CONSTRAINT `stripeWebhookEvents_eventId_unique` UNIQUE(`eventId`)
);
--> statement-breakpoint
ALTER TABLE `businessSettings` ADD `cardFeeHandling` enum('absorb','pass_through') DEFAULT 'absorb' NOT NULL;--> statement-breakpoint
ALTER TABLE `businessSettings` ADD `depositPercentage` decimal(5,2) DEFAULT '0.00' NOT NULL;--> statement-breakpoint
ALTER TABLE `invoices` ADD `amountPaid` decimal(10,2) DEFAULT '0.00' NOT NULL;--> statement-breakpoint
ALTER TABLE `invoices` ADD `depositAmount` decimal(10,2) DEFAULT '0.00' NOT NULL;--> statement-breakpoint
ALTER TABLE `invoices` ADD `depositPercentage` decimal(5,2) DEFAULT '0.00' NOT NULL;--> statement-breakpoint
ALTER TABLE `payments` ADD `source` enum('stripe','manual') DEFAULT 'manual' NOT NULL;--> statement-breakpoint
ALTER TABLE `payments` ADD `stripeCheckoutSessionId` varchar(255);--> statement-breakpoint
ALTER TABLE `payments` ADD `stripePaymentIntentId` varchar(255);--> statement-breakpoint
ALTER TABLE `payments` ADD `stripeChargeId` varchar(255);--> statement-breakpoint
ALTER TABLE `payments` ADD `stripeCheckoutUrl` text;--> statement-breakpoint
ALTER TABLE `payments` ADD `recordedBy` int;--> statement-breakpoint
ALTER TABLE `payments` ADD `recordedAt` timestamp;