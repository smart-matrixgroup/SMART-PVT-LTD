export const company = {
  name: "SMART [PVT] LTD",
  fullName: "SMART Pvt Ltd",
  tagline: "Intelligent Solutions. Smarter Future.",
  slogan: "From Ideas to Impact",
  quote: "People + Technology = A Smarter Tomorrow",
  positioning: "Software | Accounting | Audit | Business Solutions",
  description: "SMART Pvt Ltd is a technology and business solutions company providing software development, ERP & POS systems, website & mobile app development, along with accounting, tax and audit services — all under one roof.",
  mission: "To empower businesses with technology and professional services for a smarter future.",
  vision: "To be the most trusted and innovative business solutions provider in Sri Lanka and beyond.",
  website: "https://smartpvtltd.com",
  values: "Integrity, Innovation, Client Success, Continuous Improvement.",
  
  // ⚠️ CONFIGURE_REAL_NUMBERS — these were placeholder marketing figures
  // (500+, 98%, etc.) that cannot be substantiated. Master plan section 39
  // explicitly forbids publishing unverified stats. Replace `value` with a
  // real, provable number once available, or leave the capability-based
  // copy below as-is — it makes no quantitative claim.
  stats: [
    { value: "Multi-Industry", label: "Client Base" },
    { value: "End-to-End", label: "Project Delivery" },
    { value: "Dedicated", label: "Ongoing Support" },
    { value: "3", label: "Branch Locations" },
  ],

  trustMetrics: [
    { value: "Multi-Industry", label: "Clients Served" },
    { value: "Transparent", label: "Pricing & Scope" },
    { value: "End-to-End", label: "Project Delivery" },
    { value: "Dedicated", label: "Post-Launch Support" },
  ],

  // ⚠️ CONFIGURE_OFFICIAL_DETAILS — the address below is the owner-confirmed
  // office location. Phone / WhatsApp are still unverified placeholders
  // (see master plan section 21) — replace them with SMART's actual
  // registered numbers before launch.
  contact: {
    phone: "+94 26 222 1234",
    phoneDisplay: "+94 26 222 1234",
    whatsapp: "+94770000000",
    whatsappDisplay: "+94 77 000 0000",
    email: "info@smartpvtltd.com",
    address: "135, 2nd Floor, Inner Harbour Rd, Orrshill, Trincomalee 31000, Sri Lanka",
    country: "Sri Lanka",
    currency: "LKR",
    businessHours: "Mon – Fri: 8:30 AM – 6:00 PM | Sat: 9:00 AM – 1:00 PM",
  },

  social: {
    facebook: "https://facebook.com/smartpvtltd",
    linkedin: "https://linkedin.com/company/smartpvtltd",
    youtube: "https://youtube.com/@smartpvtltd",
    instagram: "https://instagram.com/smartpvtltd",
  },

  logos: {
    darkMode: "/logos/SMART_LOGO_DM_WTHOT_BG_1.png",
    lightMode: "/logos/SMART_LOGO_LM_WTHOT_BG.png",
    headOnly: "/logos/SMART_LOGO_ONLY_HEAD.png",
    fullLight: "/logos/SMART_LOGO_LM.png",
    // Admin / ERP brand mark — reuses the SAME public website logo files
    // (single source of truth). Expanded sidebar: full dark-mode logo;
    // collapsed sidebar / mobile drawer: head-only mark.
    admin: "/logos/SMART_LOGO_DM_WTHOT_BG_1.png",
    adminCollapsed: "/logos/SMART_LOGO_ONLY_HEAD.png",
    adminFallback: "/logos/SMART_LOGO_DM_WTHOT_BG_1.png",
  },

  // 9-Step Delivery Standard — used by ProcessTimeline component in About page
  processSteps: [
    {
      step: 1,
      title: "Discovery & Requirement Analysis",
      desc: "We meet with your team to understand your business operations, pain points, existing systems, and goals before writing a single line of code."
    },
    {
      step: 2,
      title: "Scope Definition & Proposal",
      desc: "A detailed project scope document is prepared covering modules, timelines, milestone structure, and transparent pricing — no hidden costs."
    },
    {
      step: 3,
      title: "UI/UX Blueprint & Wireframing",
      desc: "Screen-by-screen wireframes and design blueprints are created and reviewed with your team to ensure the product fits your workflow."
    },
    {
      step: 4,
      title: "Database & Architecture Design",
      desc: "We design the data models, API structure, and system architecture to ensure scalability, security, and performance from day one."
    },
    {
      step: 5,
      title: "Agile Development & Sprints",
      desc: "Development is executed in structured sprints with regular progress updates, demo sessions, and client feedback loops throughout."
    },
    {
      step: 6,
      title: "Quality Assurance & Testing",
      desc: "Thorough functional, performance, and security testing is carried out across all devices and browsers before any deployment."
    },
    {
      step: 7,
      title: "Client Review & Acceptance",
      desc: "You review the complete system in a staging environment. All change requests are addressed before final sign-off and go-live."
    },
    {
      step: 8,
      title: "Production Deployment & Handover",
      desc: "The system is deployed to your live environment with full documentation, admin credentials, and a staff training walkthrough session."
    },
    {
      step: 9,
      title: "Ongoing Support & Maintenance",
      desc: "Post-launch warranty support, SLA maintenance packages, and continuous improvement options ensure your system evolves with your business."
    }
  ]
};

export const DEFAULT_BANK_DETAILS = {
  bankName: 'SDB Bank',
  accountName: 'SMART (PVT) LTD',
  accountNumber: '000003411682',
  branch: 'Trincomalee',
  accountType: '',
  swiftCode: '',
  instructions: '',
};

export const QUOTATION_LETTERHEAD = {
  companyName: 'SMART (PVT) LTD',
  addressLine1: "135, 2nd Floor, Inner Harbour Road, Orr's Hill,",
  addressLine2: 'Trincomalee 31000, Sri Lanka.',
  phones: '+94 78 9999 786 | +94 26 222 7878',
  webLine: 'info@findmysmart.com | www.findmysmart.com',
  regNo: 'Company Reg. No. PV 0027791',
  footerLine: 'SMART (PVT) LTD | INTELLIGENT SOLUTIONS. SMARTER FUTURE.',
  signatoryName: 'Sanjeev T',
  signatoryTitle: 'Director',
};
