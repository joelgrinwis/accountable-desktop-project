-- The tables of Accountable as the Python backend's last migration (0014) leaves them.
CREATE TABLE "activities" (
  id INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
  type TEXT NOT NULL,
  contact_id INTEGER,
  deal_id INTEGER,
  description TEXT NOT NULL,
  occurred_at DATETIME NOT NULL,
  follow_up_date DATE,
  follow_up_done BOOLEAN NOT NULL,
  created_at DATETIME NOT NULL,
  updated_at DATETIME NOT NULL,
  created_by TEXT,
  updated_by TEXT,
  CONSTRAINT fk_activities_contact_id_contacts FOREIGN KEY(contact_id) REFERENCES contacts (id) ON DELETE CASCADE,
  CONSTRAINT fk_activities_deal_id_deals FOREIGN KEY(deal_id) REFERENCES deals (id) ON DELETE CASCADE,
  CONSTRAINT ck_activities_one_parent CHECK ((contact_id IS NULL) != (deal_id IS NULL)),
  CONSTRAINT fk_activities_created_by_users FOREIGN KEY(created_by) REFERENCES users (id),
  CONSTRAINT fk_activities_updated_by_users FOREIGN KEY(updated_by) REFERENCES users (id)
);

CREATE TABLE bills (
  id INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
  organization_id INTEGER NOT NULL,
  bill_number TEXT NOT NULL,
  bill_number_key TEXT NOT NULL,
  bill_date DATE NOT NULL,
  due_date DATE NOT NULL,
  amount_cents BIGINT NOT NULL,
  tax_cents BIGINT NOT NULL,
  category TEXT NOT NULL,
  notes TEXT,
  paid_on DATE,
  created_at DATETIME NOT NULL,
  updated_at DATETIME NOT NULL,
  created_by TEXT,
  updated_by TEXT,
  CONSTRAINT ck_bills_category CHECK (category IN ('software', 'contractors', 'travel', 'office', 'marketing', 'other')),
  CONSTRAINT fk_bills_organization_id_organizations FOREIGN KEY(organization_id) REFERENCES organizations (id),
  CONSTRAINT fk_bills_created_by_users FOREIGN KEY(created_by) REFERENCES users (id),
  CONSTRAINT fk_bills_updated_by_users FOREIGN KEY(updated_by) REFERENCES users (id)
);

CREATE TABLE company_logo (
  id INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
  image BLOB NOT NULL,
  media_type TEXT NOT NULL,
  width INTEGER NOT NULL,
  height INTEGER NOT NULL,
  created_at DATETIME NOT NULL,
  updated_at DATETIME NOT NULL,
  CONSTRAINT ck_company_logo_one_row CHECK (id = 1)
);

CREATE TABLE "company_settings" (
  id INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
  company_name TEXT,
  address TEXT,
  email TEXT,
  phone TEXT,
  tax_label TEXT DEFAULT 'Sales tax',
  tax_rate INTEGER DEFAULT '0' NOT NULL,
  payment_terms_days INTEGER DEFAULT '30' NOT NULL,
  quote_prefix TEXT DEFAULT 'QT-' NOT NULL,
  invoice_prefix TEXT DEFAULT 'INV-' NOT NULL,
  created_at DATETIME NOT NULL,
  updated_at DATETIME NOT NULL,
  updated_by TEXT,
  invoice_design TEXT DEFAULT 'classic' NOT NULL,
  accent_color TEXT DEFAULT '#073B4C' NOT NULL,
  opening_balance_cents BIGINT,
  opening_balance_on DATE,
  CONSTRAINT ck_company_settings_one_row CHECK (id = 1),
  CONSTRAINT fk_company_settings_updated_by_users FOREIGN KEY(updated_by) REFERENCES users (id),
  CONSTRAINT ck_company_settings_opening_balance_together CHECK ((opening_balance_cents IS NULL) = (opening_balance_on IS NULL))
);

CREATE TABLE "contacts" (
  id INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  email TEXT,
  phone TEXT,
  job_title TEXT,
  organization_id INTEGER,
  status TEXT NOT NULL,
  created_at DATETIME NOT NULL,
  updated_at DATETIME NOT NULL,
  created_by TEXT,
  updated_by TEXT,
  CONSTRAINT fk_contacts_organization_id_organizations FOREIGN KEY(organization_id) REFERENCES organizations (id) ON DELETE SET NULL,
  CONSTRAINT fk_contacts_created_by_users FOREIGN KEY(created_by) REFERENCES users (id),
  CONSTRAINT fk_contacts_updated_by_users FOREIGN KEY(updated_by) REFERENCES users (id)
);

CREATE TABLE "deals" (
  id INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  organization_id INTEGER,
  main_contact_id INTEGER,
  stage TEXT NOT NULL,
  value BIGINT NOT NULL,
  probability INTEGER NOT NULL,
  close_date DATE NOT NULL,
  position INTEGER NOT NULL,
  created_at DATETIME NOT NULL,
  updated_at DATETIME NOT NULL,
  created_by TEXT,
  updated_by TEXT,
  CONSTRAINT fk_deals_organization_id_organizations FOREIGN KEY(organization_id) REFERENCES organizations (id) ON DELETE SET NULL,
  CONSTRAINT fk_deals_main_contact_id_contacts FOREIGN KEY(main_contact_id) REFERENCES contacts (id) ON DELETE SET NULL,
  CONSTRAINT fk_deals_created_by_users FOREIGN KEY(created_by) REFERENCES users (id),
  CONSTRAINT fk_deals_updated_by_users FOREIGN KEY(updated_by) REFERENCES users (id)
);

CREATE TABLE invoice_lines (
  id INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
  invoice_id INTEGER NOT NULL,
  position INTEGER NOT NULL,
  product_id INTEGER NOT NULL,
  name TEXT NOT NULL,
  description TEXT,
  quantity INTEGER NOT NULL,
  unit_price_cents BIGINT NOT NULL,
  created_at DATETIME NOT NULL,
  CONSTRAINT fk_invoice_lines_invoice_id_invoices FOREIGN KEY(invoice_id) REFERENCES invoices (id) ON DELETE CASCADE,
  CONSTRAINT fk_invoice_lines_product_id_products FOREIGN KEY(product_id) REFERENCES products (id)
);

CREATE TABLE "invoices" (
  id INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
  deal_id INTEGER NOT NULL,
  organization_id INTEGER,
  status TEXT NOT NULL,
  number TEXT,
  bill_to TEXT,
  issue_date DATE,
  due_date DATE,
  company_name TEXT,
  company_address TEXT,
  company_email TEXT,
  company_phone TEXT,
  tax_label TEXT,
  tax_rate INTEGER,
  subtotal_cents BIGINT,
  tax_cents BIGINT,
  total_cents BIGINT,
  issued_by TEXT,
  voided_by TEXT,
  voided_at DATETIME,
  created_at DATETIME NOT NULL,
  updated_at DATETIME NOT NULL,
  created_by TEXT,
  updated_by TEXT,
  issue_order INTEGER,
  quote_id INTEGER,
  CONSTRAINT fk_invoices_created_by_users FOREIGN KEY(created_by) REFERENCES users (id),
  CONSTRAINT fk_invoices_deal_id_deals FOREIGN KEY(deal_id) REFERENCES deals (id),
  CONSTRAINT fk_invoices_voided_by_users FOREIGN KEY(voided_by) REFERENCES users (id),
  CONSTRAINT fk_invoices_organization_id_organizations FOREIGN KEY(organization_id) REFERENCES organizations (id),
  CONSTRAINT fk_invoices_issued_by_users FOREIGN KEY(issued_by) REFERENCES users (id),
  CONSTRAINT fk_invoices_updated_by_users FOREIGN KEY(updated_by) REFERENCES users (id),
  CONSTRAINT fk_invoices_quote_id_quotes FOREIGN KEY(quote_id) REFERENCES quotes (id)
);

CREATE TABLE journal_entries (
  id INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
  entry_date DATE NOT NULL,
  kind TEXT NOT NULL,
  source_id INTEGER NOT NULL,
  event TEXT NOT NULL,
  link TEXT NOT NULL,
  reverses_id INTEGER,
  created_by TEXT,
  created_at DATETIME NOT NULL, description TEXT DEFAULT '' NOT NULL, document TEXT,
  CONSTRAINT fk_journal_entries_reverses_id_journal_entries FOREIGN KEY(reverses_id) REFERENCES journal_entries (id),
  CONSTRAINT fk_journal_entries_created_by_users FOREIGN KEY(created_by) REFERENCES users (id)
);

CREATE TABLE journal_lines (
  id INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
  entry_id INTEGER NOT NULL,
  account TEXT NOT NULL,
  debit_cents BIGINT NOT NULL,
  credit_cents BIGINT NOT NULL,
  created_at DATETIME NOT NULL,
  CONSTRAINT ck_journal_lines_account CHECK (account IN ('cash', 'receivable', 'payable', 'tax_payable', 'owners_equity', 'revenue', 'expense_software', 'expense_contractors', 'expense_travel', 'expense_office', 'expense_marketing', 'expense_other')),
  CONSTRAINT ck_journal_lines_one_side CHECK (debit_cents > 0 AND credit_cents = 0 OR credit_cents > 0 AND debit_cents = 0),
  CONSTRAINT fk_journal_lines_entry_id_journal_entries FOREIGN KEY(entry_id) REFERENCES journal_entries (id)
);

CREATE TABLE number_counters (
  id INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
  kind TEXT NOT NULL,
  last_number INTEGER NOT NULL,
  created_at DATETIME NOT NULL,
  updated_at DATETIME NOT NULL
);

CREATE TABLE "organizations" (
  id INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  website TEXT,
  industry TEXT,
  notes TEXT,
  created_at DATETIME NOT NULL,
  updated_at DATETIME NOT NULL,
  created_by TEXT,
  updated_by TEXT,
  CONSTRAINT fk_organizations_created_by_users FOREIGN KEY(created_by) REFERENCES users (id),
  CONSTRAINT fk_organizations_updated_by_users FOREIGN KEY(updated_by) REFERENCES users (id)
);

CREATE TABLE payments (
  id INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
  invoice_id INTEGER NOT NULL,
  paid_on DATE NOT NULL,
  amount_cents BIGINT NOT NULL,
  method TEXT NOT NULL,
  reference TEXT,
  created_at DATETIME NOT NULL,
  created_by TEXT,
  CONSTRAINT fk_payments_invoice_id_invoices FOREIGN KEY(invoice_id) REFERENCES invoices (id),
  CONSTRAINT fk_payments_created_by_users FOREIGN KEY(created_by) REFERENCES users (id)
);

CREATE TABLE products (
  id INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  name_key TEXT NOT NULL,
  description TEXT,
  unit_price_cents BIGINT NOT NULL,
  active BOOLEAN NOT NULL,
  created_at DATETIME NOT NULL,
  updated_at DATETIME NOT NULL,
  created_by TEXT,
  updated_by TEXT,
  CONSTRAINT fk_products_created_by_users FOREIGN KEY(created_by) REFERENCES users (id),
  CONSTRAINT fk_products_updated_by_users FOREIGN KEY(updated_by) REFERENCES users (id)
);

CREATE TABLE quote_lines (
  id INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
  quote_id INTEGER NOT NULL,
  position INTEGER NOT NULL,
  product_id INTEGER NOT NULL,
  name TEXT NOT NULL,
  description TEXT,
  quantity INTEGER NOT NULL,
  unit_price_cents BIGINT NOT NULL,
  created_at DATETIME NOT NULL,
  updated_at DATETIME NOT NULL,
  CONSTRAINT fk_quote_lines_quote_id_quotes FOREIGN KEY(quote_id) REFERENCES quotes (id) ON DELETE CASCADE,
  CONSTRAINT fk_quote_lines_product_id_products FOREIGN KEY(product_id) REFERENCES products (id)
);

CREATE TABLE quotes (
  id INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
  number TEXT NOT NULL,
  deal_id INTEGER NOT NULL,
  status TEXT NOT NULL,
  quote_date DATE NOT NULL,
  valid_until DATE NOT NULL,
  subtotal_cents BIGINT NOT NULL,
  company_name TEXT,
  company_address TEXT,
  company_email TEXT,
  company_phone TEXT,
  tax_label TEXT,
  tax_rate INTEGER,
  prepared_for_organization TEXT,
  prepared_for_contact TEXT,
  prepared_for_email TEXT,
  sent_on DATE,
  decided_on DATE,
  created_at DATETIME NOT NULL,
  updated_at DATETIME NOT NULL,
  created_by TEXT,
  updated_by TEXT,
  CONSTRAINT ck_quotes_status CHECK (status IN ('draft', 'sent', 'accepted', 'declined')),
  CONSTRAINT fk_quotes_deal_id_deals FOREIGN KEY(deal_id) REFERENCES deals (id),
  CONSTRAINT fk_quotes_created_by_users FOREIGN KEY(created_by) REFERENCES users (id),
  CONSTRAINT fk_quotes_updated_by_users FOREIGN KEY(updated_by) REFERENCES users (id)
);

CREATE TABLE "stage_changes" (
  id INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
  deal_id INTEGER NOT NULL,
  from_stage TEXT NOT NULL,
  to_stage TEXT NOT NULL,
  changed_at DATETIME NOT NULL,
  created_at DATETIME NOT NULL,
  created_by TEXT,
  CONSTRAINT fk_stage_changes_deal_id_deals FOREIGN KEY(deal_id) REFERENCES deals (id) ON DELETE CASCADE,
  CONSTRAINT fk_stage_changes_created_by_users FOREIGN KEY(created_by) REFERENCES users (id)
);

CREATE TABLE users (
  id TEXT NOT NULL,
  name TEXT,
  email TEXT NOT NULL,
  created_at DATETIME NOT NULL,
  updated_at DATETIME NOT NULL,
  CONSTRAINT pk_users PRIMARY KEY (id)
);

CREATE INDEX ix_activities_contact_id ON activities (contact_id);

CREATE INDEX ix_activities_created_by ON activities (created_by);

CREATE INDEX ix_activities_deal_id ON activities (deal_id);

CREATE INDEX ix_activities_follow_up_date ON activities (follow_up_date);

CREATE INDEX ix_activities_occurred_at ON activities (occurred_at);

CREATE INDEX ix_activities_updated_by ON activities (updated_by);

CREATE INDEX ix_bills_bill_date ON bills (bill_date);

CREATE INDEX ix_bills_created_by ON bills (created_by);

CREATE INDEX ix_bills_due_date ON bills (due_date);

CREATE INDEX ix_bills_organization_id ON bills (organization_id);

CREATE UNIQUE INDEX ix_bills_supplier_number ON bills (organization_id, bill_number_key);

CREATE INDEX ix_bills_updated_by ON bills (updated_by);

CREATE INDEX ix_company_settings_updated_by ON company_settings (updated_by);

CREATE INDEX ix_contacts_created_by ON contacts (created_by);

CREATE INDEX ix_contacts_organization_id ON contacts (organization_id);

CREATE INDEX ix_contacts_updated_by ON contacts (updated_by);

CREATE INDEX ix_deals_created_by ON deals (created_by);

CREATE INDEX ix_deals_main_contact_id ON deals (main_contact_id);

CREATE INDEX ix_deals_organization_id ON deals (organization_id);

CREATE INDEX ix_deals_stage_position ON deals (stage, position);

CREATE INDEX ix_deals_updated_by ON deals (updated_by);

CREATE INDEX ix_invoice_lines_invoice_id ON invoice_lines (invoice_id);

CREATE INDEX ix_invoice_lines_product_id ON invoice_lines (product_id);

CREATE INDEX ix_invoices_created_by ON invoices (created_by);

CREATE INDEX ix_invoices_deal_id ON invoices (deal_id);

CREATE INDEX ix_invoices_due_date ON invoices (due_date);

CREATE INDEX ix_invoices_issued_by ON invoices (issued_by);

CREATE UNIQUE INDEX ix_invoices_number ON invoices (number);

CREATE INDEX ix_invoices_organization_id ON invoices (organization_id);

CREATE UNIQUE INDEX ix_invoices_quote_id ON invoices (quote_id);

CREATE INDEX ix_invoices_updated_by ON invoices (updated_by);

CREATE INDEX ix_invoices_voided_by ON invoices (voided_by);

CREATE INDEX ix_journal_entries_created_by ON journal_entries (created_by);

CREATE INDEX ix_journal_entries_entry_date ON journal_entries (entry_date);

CREATE UNIQUE INDEX ix_journal_entries_reverses_id ON journal_entries (reverses_id);

CREATE INDEX ix_journal_entries_source ON journal_entries (kind, source_id);

CREATE INDEX ix_journal_lines_account ON journal_lines (account);

CREATE INDEX ix_journal_lines_account_entry ON journal_lines (account, entry_id);

CREATE INDEX ix_journal_lines_entry_id ON journal_lines (entry_id);

CREATE UNIQUE INDEX ix_number_counters_kind ON number_counters (kind);

CREATE INDEX ix_organizations_created_by ON organizations (created_by);

CREATE INDEX ix_organizations_updated_by ON organizations (updated_by);

CREATE INDEX ix_payments_created_by ON payments (created_by);

CREATE INDEX ix_payments_invoice_id ON payments (invoice_id);

CREATE INDEX ix_payments_paid_on ON payments (paid_on);

CREATE INDEX ix_products_created_by ON products (created_by);

CREATE UNIQUE INDEX ix_products_name_key ON products (name_key);

CREATE INDEX ix_products_updated_by ON products (updated_by);

CREATE INDEX ix_quote_lines_product_id ON quote_lines (product_id);

CREATE INDEX ix_quote_lines_quote_id ON quote_lines (quote_id);

CREATE INDEX ix_quote_lines_quote_id_position ON quote_lines (quote_id, position);

CREATE INDEX ix_quotes_created_by ON quotes (created_by);

CREATE INDEX ix_quotes_deal_id ON quotes (deal_id);

CREATE UNIQUE INDEX ix_quotes_one_accepted_per_deal ON quotes (deal_id) WHERE status = 'accepted';

CREATE INDEX ix_quotes_updated_by ON quotes (updated_by);

CREATE INDEX ix_stage_changes_changed_at ON stage_changes (changed_at);

CREATE INDEX ix_stage_changes_created_by ON stage_changes (created_by);

CREATE INDEX ix_stage_changes_deal_id ON stage_changes (deal_id);
