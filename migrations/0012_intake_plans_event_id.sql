-- Price qualifiers look up committed Intake Plans for each event on the agenda.
CREATE INDEX IF NOT EXISTS intake_plans_event_id ON intake_plans(event_id);
