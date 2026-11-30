ALTER TABLE `clientCommunications` DROP FOREIGN KEY `clientCommunications_clientId_clients_id_fk`;
--> statement-breakpoint
ALTER TABLE `clientCommunications` ADD CONSTRAINT `clientCommunications_clientId_clients_id_fk` FOREIGN KEY (`clientId`) REFERENCES `clients`(`id`) ON DELETE cascade ON UPDATE no action;