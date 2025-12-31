# Handyman Pro - Mobile App Design Document

## Overview
Handyman Pro is a comprehensive field service management mobile app for handyman businesses. It enables business owners and technicians to manage clients, track service requests, schedule jobs, monitor technician locations via GPS, provide a customer portal, and process payments.

---

## Screen List

### 1. **Dashboard (Home)**
- Overview of today's jobs, pending requests, and key metrics
- Quick action buttons for common tasks
- Revenue summary and job completion stats

### 2. **Clients**
- Client list with search and filter
- Client detail view with contact info, service history, notes
- Add/Edit client form

### 3. **Service Requests**
- List of all service requests with status filters (New, In Progress, Completed, Cancelled)
- Request detail view with job info, assigned technician, timeline
- Create new service request form

### 4. **Schedule (Calendar)**
- Calendar view (day/week/month)
- Job slots with technician assignments
- Drag-and-drop scheduling (simplified tap-to-assign on mobile)

### 5. **Technicians**
- Technician list with availability status
- Technician detail with skills, certifications, assigned jobs
- GPS location map showing all active technicians

### 6. **GPS Tracking**
- Real-time map with technician locations
- Route optimization suggestions
- Estimated arrival times for customers

### 7. **Customer Portal**
- Customer login/signup
- View service history and upcoming appointments
- Request new service
- View invoices and make payments

### 8. **Payments**
- Invoice list with payment status
- Create/send invoice
- Payment processing (credit card, digital wallet)
- Payment history and reports

### 9. **Settings**
- Business profile
- Notification preferences
- Service categories management
- User management (admin only)

---

## Primary Content and Functionality

### Dashboard
| Element | Content |
|---------|---------|
| Stats Cards | Today's jobs count, pending requests, revenue today, completed jobs |
| Job Timeline | Scrollable list of today's scheduled jobs with time and client |
| Quick Actions | Add Client, New Request, View Schedule, Track Technicians |
| Alerts | Overdue jobs, pending approvals, payment reminders |

### Clients
| Element | Content |
|---------|---------|
| Client Card | Name, phone, email, address, total jobs count |
| Client Detail | Full contact info, service history list, notes, total spent |
| Add Form | Name, phone, email, address, notes |

### Service Requests
| Element | Content |
|---------|---------|
| Request Card | Title, client name, status badge, scheduled date, assigned tech |
| Request Detail | Full description, photos, timeline, materials needed, cost estimate |
| Create Form | Client selection, service type, description, priority, preferred date |

### Schedule
| Element | Content |
|---------|---------|
| Calendar Grid | Day/week view with time slots |
| Job Block | Client name, service type, technician avatar, duration |
| Unassigned Queue | Jobs needing assignment |

### Technicians
| Element | Content |
|---------|---------|
| Tech Card | Name, avatar, status (Available/On Job/Off), current job |
| Tech Detail | Skills, certifications, job history, performance metrics |
| Map View | Pin markers for each technician with status color |

### Payments
| Element | Content |
|---------|---------|
| Invoice Card | Invoice #, client, amount, status (Paid/Pending/Overdue) |
| Invoice Detail | Line items, tax, total, payment history, send/resend options |
| Payment Form | Amount, payment method selection, process button |

---

## Key User Flows

### Flow 1: Create New Service Request
1. Tap "+" button or "New Request" on dashboard
2. Select existing client or create new
3. Choose service category (Plumbing, Electrical, General, etc.)
4. Enter description and upload photos (optional)
5. Set priority and preferred date/time
6. Review and submit
7. Request appears in queue for scheduling

### Flow 2: Schedule a Job
1. Navigate to Schedule tab
2. View unassigned requests in queue
3. Tap request to view details
4. Tap "Assign" button
5. Select technician from available list
6. Confirm date/time slot
7. Job appears on calendar and technician's schedule

### Flow 3: Track Technician Location
1. Navigate to GPS Tracking screen
2. View map with all active technicians
3. Tap technician pin for details
4. See current job, ETA, route
5. Option to call or message technician

### Flow 4: Process Payment
1. Navigate to Payments tab
2. Select pending invoice
3. Tap "Collect Payment"
4. Choose payment method (Card/Cash/Digital)
5. For card: enter details or use saved card
6. Process payment
7. Receipt sent to customer automatically

### Flow 5: Customer Portal - Request Service
1. Customer logs in to portal
2. Taps "Request Service"
3. Selects service type
4. Describes issue
5. Chooses preferred date/time
6. Submits request
7. Receives confirmation and tracking number

---

## Color Choices

| Token | Light Mode | Dark Mode | Usage |
|-------|------------|-----------|-------|
| `primary` | #2563EB (Blue) | #3B82F6 | Primary actions, links, active states |
| `background` | #F8FAFC | #0F172A | Screen backgrounds |
| `surface` | #FFFFFF | #1E293B | Cards, elevated surfaces |
| `foreground` | #0F172A | #F1F5F9 | Primary text |
| `muted` | #64748B | #94A3B8 | Secondary text, placeholders |
| `border` | #E2E8F0 | #334155 | Borders, dividers |
| `success` | #10B981 | #34D399 | Completed status, success messages |
| `warning` | #F59E0B | #FBBF24 | Pending status, warnings |
| `error` | #EF4444 | #F87171 | Errors, overdue items |

### Status Colors
- **New/Pending**: Warning (amber)
- **In Progress**: Primary (blue)
- **Completed**: Success (green)
- **Cancelled/Overdue**: Error (red)

---

## Navigation Structure

```
Tab Bar (5 tabs)
├── Dashboard (Home icon)
├── Clients (Users icon)
├── Requests (Clipboard icon)
├── Schedule (Calendar icon)
└── More (Menu icon)
    ├── Technicians
    ├── GPS Tracking
    ├── Payments
    ├── Customer Portal
    └── Settings
```

---

## Data Models (Summary)

### Client
- id, name, email, phone, address, notes, createdAt

### ServiceRequest
- id, clientId, title, description, serviceType, status, priority, scheduledDate, technicianId, estimatedCost, actualCost, notes, createdAt

### Technician
- id, name, email, phone, skills, status, currentLocation, currentJobId

### Job (Scheduled Service)
- id, requestId, technicianId, scheduledStart, scheduledEnd, actualStart, actualEnd, status

### Invoice
- id, requestId, clientId, items, subtotal, tax, total, status, paidAt, paymentMethod

### Payment
- id, invoiceId, amount, method, transactionId, status, processedAt

---

## Mobile-First Considerations

1. **One-handed usage**: Primary actions within thumb reach
2. **Large tap targets**: Minimum 44x44pt for all interactive elements
3. **Pull-to-refresh**: On all list screens
4. **Swipe actions**: Quick actions on list items (call, message, delete)
5. **Offline support**: Cache recent data for field use
6. **Push notifications**: Job updates, payment received, new requests
7. **Quick entry**: Minimal required fields, smart defaults
