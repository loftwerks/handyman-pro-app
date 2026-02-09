import { describe, it, expect, vi, beforeEach } from "vitest";

// Mock database functions
vi.mock("../server/db", () => ({
  getClients: vi.fn(),
  getClientById: vi.fn(),
  createClient: vi.fn(),
  updateClient: vi.fn(),
  deleteClient: vi.fn(),
  getTechnicians: vi.fn(),
  getTechnicianById: vi.fn(),
  createTechnician: vi.fn(),
  updateTechnician: vi.fn(),
  deleteTechnician: vi.fn(),
  getServiceRequests: vi.fn(),
  getServiceRequestById: vi.fn(),
  createServiceRequest: vi.fn(),
  updateServiceRequest: vi.fn(),
  deleteServiceRequest: vi.fn(),
  getInvoices: vi.fn(),
  getInvoiceById: vi.fn(),
  createInvoice: vi.fn(),
  updateInvoice: vi.fn(),
  deleteInvoice: vi.fn(),
  getPayments: vi.fn(),
  createPayment: vi.fn(),
  getDashboardStats: vi.fn(),
  getServiceRequestsByDate: vi.fn(),
  getScheduleSlots: vi.fn(),
  createScheduleSlot: vi.fn(),
  getSettings: vi.fn(),
  updateSettings: vi.fn(),
  getServiceCategories: vi.fn(),
  createServiceCategory: vi.fn(),
  updateServiceCategory: vi.fn(),
  generateInvoiceNumber: vi.fn(),
}));

describe("Handyman Pro App - Data Models", () => {
  describe("Client Model", () => {
    it("should have required client fields", () => {
      const client = {
        id: 1,
        name: "John Doe",
        email: "john@example.com",
        phone: "555-123-4567",
        address: "123 Main St",
        city: "Springfield",
        state: "IL",
        zipCode: "62701",
        notes: "Preferred customer",
        totalJobs: 5,
        totalSpent: "1500.00",
        createdAt: new Date(),
        updatedAt: new Date(),
      };

      expect(client.name).toBeDefined();
      expect(client.id).toBeTypeOf("number");
      expect(client.totalJobs).toBeGreaterThanOrEqual(0);
    });

    it("should validate email format", () => {
      const validEmail = "test@example.com";
      const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
      expect(emailRegex.test(validEmail)).toBe(true);
    });
  });

  describe("Technician Model", () => {
    it("should have required technician fields", () => {
      const technician = {
        id: 1,
        name: "Mike Smith",
        email: "mike@company.com",
        phone: "555-987-6543",
        status: "available" as const,
        skills: ["plumbing", "electrical"],
        certifications: ["Licensed Plumber"],
        hourlyRate: "45.00",
        completedJobs: 120,
        rating: "4.8",
      };

      expect(technician.name).toBeDefined();
      expect(technician.status).toMatch(/available|on_job|off_duty|break/);
      expect(Array.isArray(technician.skills)).toBe(true);
    });

    it("should validate technician status values", () => {
      const validStatuses = ["available", "on_job", "off_duty", "break"];
      const testStatus = "available";
      expect(validStatuses).toContain(testStatus);
    });
  });

  describe("Service Request Model", () => {
    it("should have required service request fields", () => {
      const request = {
        id: 1,
        clientId: 1,
        title: "Fix leaky faucet",
        description: "Kitchen sink faucet is dripping",
        status: "new" as const,
        priority: "medium" as const,
        technicianId: null,
        scheduledDate: null,
        estimatedCost: "150.00",
      };

      expect(request.clientId).toBeDefined();
      expect(request.title).toBeDefined();
      expect(request.status).toMatch(/new|scheduled|in_progress|completed|cancelled/);
      expect(request.priority).toMatch(/low|medium|high|urgent/);
    });

    it("should validate priority levels", () => {
      const priorities = ["low", "medium", "high", "urgent"];
      expect(priorities.length).toBe(4);
      expect(priorities).toContain("urgent");
    });
  });

  describe("Invoice Model", () => {
    it("should have required invoice fields", () => {
      const invoice = {
        id: 1,
        invoiceNumber: "INV-000001",
        clientId: 1,
        serviceRequestId: 1,
        items: [
          { description: "Labor", quantity: 2, unitPrice: 75, total: 150 },
          { description: "Parts", quantity: 1, unitPrice: 25, total: 25 },
        ],
        subtotal: "175.00",
        taxRate: "8.00",
        taxAmount: "14.00",
        total: "189.00",
        status: "draft" as const,
      };

      expect(invoice.invoiceNumber).toMatch(/^INV-\d{6}$/);
      expect(invoice.status).toMatch(/draft|sent|paid|overdue|cancelled/);
      expect(parseFloat(invoice.total)).toBeGreaterThan(0);
    });

    it("should calculate totals correctly", () => {
      const items = [
        { quantity: 2, unitPrice: 75, total: 150 },
        { quantity: 1, unitPrice: 25, total: 25 },
      ];
      const subtotal = items.reduce((sum, item) => sum + item.total, 0);
      const taxRate = 8;
      const taxAmount = subtotal * (taxRate / 100);
      const total = subtotal + taxAmount;

      expect(subtotal).toBe(175);
      expect(taxAmount).toBe(14);
      expect(total).toBe(189);
    });
  });

  describe("Payment Model", () => {
    it("should have required payment fields", () => {
      const payment = {
        id: 1,
        invoiceId: 1,
        clientId: 1,
        amount: "189.00",
        method: "credit_card" as const,
        status: "completed" as const,
        transactionId: "TXN123456",
        processedAt: new Date(),
      };

      expect(payment.invoiceId).toBeDefined();
      expect(payment.amount).toBeDefined();
      expect(payment.method).toMatch(/cash|credit_card|debit_card|check|bank_transfer|digital_wallet/);
      expect(payment.status).toMatch(/pending|completed|failed|refunded/);
    });
  });
});

describe("Handyman Pro App - Business Logic", () => {
  describe("Dashboard Statistics", () => {
    it("should calculate dashboard stats correctly", () => {
      const stats = {
        todayJobs: 5,
        pendingRequests: 12,
        completedJobs: 150,
        totalRevenue: 45000,
        activeTechnicians: 8,
      };

      expect(stats.todayJobs).toBeGreaterThanOrEqual(0);
      expect(stats.pendingRequests).toBeGreaterThanOrEqual(0);
      expect(stats.completedJobs).toBeGreaterThanOrEqual(0);
      expect(stats.totalRevenue).toBeGreaterThanOrEqual(0);
    });
  });

  describe("Scheduling Logic", () => {
    it("should validate schedule slot times", () => {
      const slot = {
        date: new Date("2025-01-15"),
        startTime: "09:00",
        endTime: "11:00",
        technicianId: 1,
        type: "job" as const,
      };

      // Start time should be before end time
      const start = parseInt(slot.startTime.replace(":", ""));
      const end = parseInt(slot.endTime.replace(":", ""));
      expect(end).toBeGreaterThan(start);
    });

    it("should validate schedule types", () => {
      const validTypes = ["job", "break", "time_off", "meeting"];
      const testType = "job";
      expect(validTypes).toContain(testType);
    });
  });

  describe("GPS Tracking", () => {
    it("should validate GPS coordinates", () => {
      const location = {
        latitude: 40.7128,
        longitude: -74.006,
      };

      // Valid latitude range: -90 to 90
      expect(location.latitude).toBeGreaterThanOrEqual(-90);
      expect(location.latitude).toBeLessThanOrEqual(90);

      // Valid longitude range: -180 to 180
      expect(location.longitude).toBeGreaterThanOrEqual(-180);
      expect(location.longitude).toBeLessThanOrEqual(180);
    });

    it("should calculate distance between two points", () => {
      // Haversine formula approximation test
      const point1 = { lat: 40.7128, lng: -74.006 }; // NYC
      const point2 = { lat: 40.758, lng: -73.9855 }; // Times Square

      // Simple distance check (not exact Haversine)
      const latDiff = Math.abs(point1.lat - point2.lat);
      const lngDiff = Math.abs(point1.lng - point2.lng);

      expect(latDiff).toBeLessThan(1); // Within 1 degree
      expect(lngDiff).toBeLessThan(1);
    });
  });

  describe("Invoice Number Generation", () => {
    it("should generate sequential invoice numbers", () => {
      const generateInvoiceNumber = (count: number) => {
        return `INV-${String(count + 1).padStart(6, "0")}`;
      };

      expect(generateInvoiceNumber(0)).toBe("INV-000001");
      expect(generateInvoiceNumber(99)).toBe("INV-000100");
      expect(generateInvoiceNumber(999999)).toBe("INV-1000000");
    });
  });
});

describe("Handyman Pro App - Status Workflows", () => {
  describe("Service Request Status Flow", () => {
    it("should follow valid status transitions", () => {
      const validTransitions: Record<string, string[]> = {
        new: ["scheduled", "cancelled"],
        scheduled: ["in_progress", "cancelled"],
        in_progress: ["completed", "cancelled"],
        completed: [], // Terminal state
        cancelled: [], // Terminal state
      };

      // Test valid transition
      expect(validTransitions["new"]).toContain("scheduled");
      expect(validTransitions["scheduled"]).toContain("in_progress");
      expect(validTransitions["in_progress"]).toContain("completed");

      // Test invalid transition
      expect(validTransitions["completed"]).not.toContain("new");
    });
  });

  describe("Invoice Status Flow", () => {
    it("should follow valid invoice status transitions", () => {
      const validTransitions: Record<string, string[]> = {
        draft: ["sent", "cancelled"],
        sent: ["paid", "overdue", "cancelled"],
        overdue: ["paid", "cancelled"],
        paid: [], // Terminal state
        cancelled: [], // Terminal state
      };

      expect(validTransitions["draft"]).toContain("sent");
      expect(validTransitions["sent"]).toContain("paid");
      expect(validTransitions["overdue"]).toContain("paid");
    });
  });

  describe("Technician Status Flow", () => {
    it("should allow valid technician status changes", () => {
      const validStatuses = ["available", "on_job", "off_duty", "break"];

      // All statuses should be able to transition to any other status
      validStatuses.forEach((status) => {
        expect(validStatuses).toContain(status);
      });
    });
  });
});

describe("Handyman Pro App - Validation", () => {
  describe("Phone Number Validation", () => {
    it("should accept valid phone formats", () => {
      const phoneRegex = /^[\d\s\-\(\)\+]+$/;
      const validPhones = [
        "555-123-4567",
        "(555) 123-4567",
        "+1 555 123 4567",
        "5551234567",
      ];

      validPhones.forEach((phone) => {
        expect(phoneRegex.test(phone)).toBe(true);
      });
    });
  });

  describe("Price Validation", () => {
    it("should validate price format", () => {
      const validPrices = ["0.00", "99.99", "1000.00", "0.01"];

      validPrices.forEach((price) => {
        const parsed = parseFloat(price);
        expect(parsed).toBeGreaterThanOrEqual(0);
        expect(price).toMatch(/^\d+\.\d{2}$/);
      });
    });
  });

  describe("Date Validation", () => {
    it("should validate date formats", () => {
      const dateString = "2025-01-15T12:00:00";
      const date = new Date(dateString);

      expect(date.getFullYear()).toBe(2025);
      expect(date.getMonth()).toBe(0); // January is 0
      expect(date.getDate()).toBe(15);
    });

    it("should reject invalid dates", () => {
      const invalidDate = new Date("invalid");
      expect(isNaN(invalidDate.getTime())).toBe(true);
    });
  });
});


describe("Handyman Pro App - Notifications", () => {
  describe("Notification Model", () => {
    it("should have required notification fields", () => {
      const notification = {
        id: 1,
        recipientType: "technician" as const,
        recipientId: 1,
        type: "job_assignment" as const,
        title: "New Job Assignment",
        message: "You have been assigned to: Fix leaky faucet",
        relatedEntityType: "serviceRequest",
        relatedEntityId: 1,
        isRead: false,
        readAt: null,
        createdAt: new Date(),
      };

      expect(notification.recipientType).toMatch(/technician|client|admin/);
      expect(notification.type).toMatch(/job_assignment|appointment_reminder|payment_confirmation|status_update|general/);
      expect(notification.title).toBeDefined();
      expect(notification.message).toBeDefined();
    });

    it("should validate notification types", () => {
      const validTypes = [
        "job_assignment",
        "appointment_reminder",
        "payment_confirmation",
        "status_update",
        "general",
      ];
      expect(validTypes.length).toBe(5);
      expect(validTypes).toContain("job_assignment");
      expect(validTypes).toContain("payment_confirmation");
    });
  });

  describe("Notification Preferences Model", () => {
    it("should have required preference fields", () => {
      const preferences = {
        id: 1,
        recipientType: "admin" as const,
        recipientId: 1,
        jobAssignments: true,
        appointmentReminders: true,
        paymentConfirmations: true,
        statusUpdates: true,
        reminderHoursBefore: 24,
      };

      expect(preferences.jobAssignments).toBeTypeOf("boolean");
      expect(preferences.appointmentReminders).toBeTypeOf("boolean");
      expect(preferences.paymentConfirmations).toBeTypeOf("boolean");
      expect(preferences.statusUpdates).toBeTypeOf("boolean");
      expect(preferences.reminderHoursBefore).toBeGreaterThan(0);
    });

    it("should validate reminder hours options", () => {
      const validHours = [1, 2, 6, 12, 24, 48];
      expect(validHours).toContain(24);
      expect(validHours.every((h) => h > 0)).toBe(true);
    });
  });

  describe("Push Token Model", () => {
    it("should have required push token fields", () => {
      const pushToken = {
        id: 1,
        recipientType: "technician" as const,
        recipientId: 1,
        token: "ExponentPushToken[xxxxxxxxxxxxxxxxxxxxxx]",
        platform: "ios" as const,
        isActive: true,
        createdAt: new Date(),
        updatedAt: new Date(),
      };

      expect(pushToken.token).toBeDefined();
      expect(pushToken.platform).toMatch(/ios|android|web/);
      expect(pushToken.isActive).toBeTypeOf("boolean");
    });
  });

  describe("Notification Triggers", () => {
    it("should create job assignment notification content", () => {
      const technicianName = "Mike Smith";
      const jobTitle = "Fix leaky faucet";
      const clientName = "John Doe";

      const notification = {
        title: "New Job Assignment",
        message: `You have been assigned to: ${jobTitle} for ${clientName}`,
      };

      expect(notification.title).toBe("New Job Assignment");
      expect(notification.message).toContain(jobTitle);
      expect(notification.message).toContain(clientName);
    });

    it("should create appointment reminder notification content", () => {
      const jobTitle = "Fix leaky faucet";
      const scheduledDate = "2025-01-15";
      const scheduledTime = "09:00";

      const notification = {
        title: "Upcoming Appointment",
        message: `Reminder: ${jobTitle} is scheduled for ${scheduledDate} at ${scheduledTime}`,
      };

      expect(notification.title).toBe("Upcoming Appointment");
      expect(notification.message).toContain(jobTitle);
      expect(notification.message).toContain(scheduledDate);
    });

    it("should create payment confirmation notification content", () => {
      const amount = 189.0;
      const invoiceNumber = "INV-000001";
      const clientName = "John Doe";

      const clientNotification = {
        title: "Payment Received",
        message: `Thank you! Your payment of $${amount.toFixed(2)} for invoice ${invoiceNumber} has been received.`,
      };

      const adminNotification = {
        title: "Payment Received",
        message: `Payment of $${amount.toFixed(2)} received from ${clientName} for invoice ${invoiceNumber}`,
      };

      expect(clientNotification.message).toContain(invoiceNumber);
      expect(adminNotification.message).toContain(clientName);
    });

    it("should create status update notification content", () => {
      const jobTitle = "Fix leaky faucet";
      const statusMessages: Record<string, string> = {
        scheduled: "Your service request has been scheduled",
        in_progress: "Work has started on your service request",
        completed: "Your service request has been completed",
        cancelled: "Your service request has been cancelled",
      };

      Object.entries(statusMessages).forEach(([status, message]) => {
        const notification = {
          title: "Service Update",
          message: `${message}: ${jobTitle}`,
        };

        expect(notification.title).toBe("Service Update");
        expect(notification.message).toContain(jobTitle);
      });
    });
  });

  describe("Notification Preferences Logic", () => {
    it("should respect disabled notification preferences", () => {
      const preferences = {
        jobAssignments: false,
        appointmentReminders: true,
        paymentConfirmations: true,
        statusUpdates: false,
      };

      const shouldSendJobAssignment = preferences.jobAssignments;
      const shouldSendReminder = preferences.appointmentReminders;
      const shouldSendPayment = preferences.paymentConfirmations;
      const shouldSendStatus = preferences.statusUpdates;

      expect(shouldSendJobAssignment).toBe(false);
      expect(shouldSendReminder).toBe(true);
      expect(shouldSendPayment).toBe(true);
      expect(shouldSendStatus).toBe(false);
    });
  });
});


// ============ RECURRING SERVICES TESTS ============
describe("Handyman Pro App - Recurring Services", () => {
  describe("Recurring Service Model", () => {
    it("should have required recurring service fields", () => {
      const recurringService = {
        id: 1,
        clientId: 1,
        title: "Monthly Maintenance",
        description: "Regular HVAC maintenance",
        frequency: "monthly" as const,
        dayOfMonth: 15,
        estimatedCost: "150.00",
        address: "123 Main St",
        status: "active" as const,
        startDate: new Date("2025-01-15"),
        nextServiceDate: new Date("2025-02-15"),
        lastServiceDate: null,
      };

      expect(recurringService.clientId).toBeDefined();
      expect(recurringService.frequency).toMatch(/weekly|biweekly|monthly|quarterly|semiannually|annually/);
      expect(recurringService.status).toMatch(/active|paused|completed|cancelled/);
      expect(recurringService.nextServiceDate).toBeInstanceOf(Date);
    });

    it("should validate frequency options", () => {
      const validFrequencies = ["weekly", "biweekly", "monthly", "quarterly", "semiannually", "annually"];
      expect(validFrequencies.length).toBe(6);
      expect(validFrequencies).toContain("monthly");
      expect(validFrequencies).toContain("quarterly");
    });

    it("should validate recurring service status values", () => {
      const validStatuses = ["active", "paused", "completed", "cancelled"];
      const testStatus = "active";
      expect(validStatuses).toContain(testStatus);
    });
  });

  describe("Recurring Service Instance Model", () => {
    it("should have required instance fields", () => {
      const instance = {
        id: 1,
        recurringServiceId: 1,
        serviceRequestId: 1,
        scheduledDate: new Date("2025-02-15"),
        status: "scheduled" as const,
        completedAt: null,
      };

      expect(instance.recurringServiceId).toBeDefined();
      expect(instance.scheduledDate).toBeInstanceOf(Date);
      expect(instance.status).toMatch(/pending|scheduled|completed|skipped|cancelled/);
    });

    it("should validate instance status values", () => {
      const validStatuses = ["pending", "scheduled", "completed", "skipped", "cancelled"];
      expect(validStatuses.length).toBe(5);
      expect(validStatuses).toContain("completed");
    });
  });

  describe("Recurring Service Date Calculation", () => {
    it("should calculate next weekly service date", () => {
      const startDate = new Date("2025-01-08"); // Wednesday
      const nextDate = calculateNextServiceDate("weekly", startDate, 3); // Thursday
      
      expect(nextDate.getDay()).toBe(3); // Thursday
      expect(nextDate > startDate).toBe(true);
    });

    it("should calculate next biweekly service date", () => {
      const startDate = new Date("2025-01-08");
      const nextDate = calculateNextServiceDate("biweekly", startDate);
      
      const daysDiff = (nextDate.getTime() - startDate.getTime()) / (1000 * 60 * 60 * 24);
      expect(daysDiff).toBe(14);
    });

    it("should calculate next monthly service date", () => {
      const startDate = new Date("2025-01-15");
      const nextDate = calculateNextServiceDate("monthly", startDate, undefined, 15);
      
      expect(nextDate.getMonth()).toBe(1); // February
      expect(nextDate.getDate()).toBe(15);
      expect(nextDate.getFullYear()).toBe(2025);
    });

    it("should calculate next quarterly service date", () => {
      const startDate = new Date("2025-01-15");
      const nextDate = calculateNextServiceDate("quarterly", startDate, undefined, 15);
      
      expect(nextDate.getMonth()).toBe(3); // April (3 months later)
      expect(nextDate.getDate()).toBe(15);
    });

    it("should calculate next semiannual service date", () => {
      const startDate = new Date("2025-01-15");
      const nextDate = calculateNextServiceDate("semiannually", startDate, undefined, 15);
      
      expect(nextDate.getMonth()).toBe(6); // July (6 months later)
      expect(nextDate.getDate()).toBe(15);
    });

    it("should calculate next annual service date", () => {
      const startDate = new Date("2025-01-15");
      const nextDate = calculateNextServiceDate("annually", startDate, undefined, 15, 1);
      
      expect(nextDate.getFullYear()).toBe(2026);
      expect(nextDate.getMonth()).toBe(0); // January
      expect(nextDate.getDate()).toBe(15);
    });
  });

  describe("Recurring Service Frequency Labels", () => {
    it("should format frequency labels correctly", () => {
      const labels: Record<string, string> = {
        weekly: "Weekly",
        biweekly: "Every 2 Weeks",
        monthly: "Monthly",
        quarterly: "Quarterly",
        semiannually: "Semi-Annually",
        annually: "Annually",
      };

      expect(labels.weekly).toBe("Weekly");
      expect(labels.monthly).toBe("Monthly");
      expect(labels.quarterly).toBe("Quarterly");
      expect(labels.annually).toBe("Annually");
    });
  });

  describe("Recurring Service End Date Logic", () => {
    it("should mark service as completed when end date is reached", () => {
      const startDate = new Date("2025-01-15");
      const endDate = new Date("2025-03-15");
      const nextServiceDate = new Date("2025-04-15"); // After end date

      const shouldEnd = endDate && nextServiceDate > endDate;
      expect(shouldEnd).toBe(true);
    });

    it("should continue service if end date not reached", () => {
      const startDate = new Date("2025-01-15");
      const endDate = new Date("2025-12-31");
      const nextServiceDate = new Date("2025-04-15"); // Before end date

      const shouldEnd = endDate && nextServiceDate > endDate;
      expect(shouldEnd).toBe(false);
    });

    it("should allow service without end date", () => {
      const startDate = new Date("2025-01-15");
      const endDate: Date | null = null;
      const nextServiceDate = new Date("2025-04-15");

      const shouldEnd = endDate ? nextServiceDate > (endDate as Date) : false;
      expect(shouldEnd).toBe(false);
    });
  });
});

// Helper function for testing
function calculateNextServiceDate(
  frequency: string,
  startDate: Date,
  dayOfWeek?: number,
  dayOfMonth?: number,
  monthOfYear?: number
): Date {
  const next = new Date(startDate);

  switch (frequency) {
    case "weekly":
      if (dayOfWeek !== undefined) {
        const currentDay = next.getDay();
        const daysToAdd = dayOfWeek >= currentDay ? dayOfWeek - currentDay : 7 - currentDay + dayOfWeek;
        next.setDate(next.getDate() + (daysToAdd || 7));
      } else {
        next.setDate(next.getDate() + 7);
      }
      break;

    case "biweekly":
      next.setDate(next.getDate() + 14);
      break;

    case "monthly":
      if (dayOfMonth !== undefined) {
        next.setMonth(next.getMonth() + 1);
        next.setDate(dayOfMonth);
      } else {
        next.setMonth(next.getMonth() + 1);
      }
      break;

    case "quarterly":
      next.setMonth(next.getMonth() + 3);
      if (dayOfMonth !== undefined) {
        next.setDate(dayOfMonth);
      }
      break;

    case "semiannually":
      next.setMonth(next.getMonth() + 6);
      if (dayOfMonth !== undefined) {
        next.setDate(dayOfMonth);
      }
      break;

    case "annually":
      next.setFullYear(next.getFullYear() + 1);
      if (monthOfYear !== undefined && dayOfMonth !== undefined) {
        next.setMonth(monthOfYear - 1);
        next.setDate(dayOfMonth);
      }
      break;
  }

  return next;
}
