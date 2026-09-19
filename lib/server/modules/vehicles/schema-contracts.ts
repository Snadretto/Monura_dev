import {
  defineSchemaTable,
  type MigrationSchemaContract
} from "@/lib/server/migration-schema";

export const VEHICLES_SCHEMA_V1: MigrationSchemaContract = {
  tables: [
    defineSchemaTable(
      "vehicles",
      {
        id: "integer",
        name: "text",
        vehicle_type: "text",
        manufacturer: "text",
        model: "text",
        variant: "text",
        model_year: "integer",
        vin: "text",
        registration_number: "text",
        ownership_type: "text",
        acquisition_date: "text",
        acquisition_odometer_km: "integer",
        acquisition_cost_rappen: "integer",
        energy_type: "text",
        notes: "text",
        created_at: "text",
        updated_at: "text"
      },
      {
        defaults: {
          id: "@sequence",
          manufacturer: "''::text",
          model: "''::text",
          variant: "''::text",
          vin: "''::text",
          registration_number: "''::text",
          ownership_type: "'owned'::text",
          acquisition_cost_rappen: "0",
          energy_type: "'none'::text",
          notes: "''::text"
        },
        nullable: ["model_year", "acquisition_date", "acquisition_odometer_km"],
        primaryKey: ["id"]
      }
    )
  ]
};

export const VEHICLES_SCHEMA_V2: MigrationSchemaContract = {
  tables: [
    ...VEHICLES_SCHEMA_V1.tables,
    defineSchemaTable(
      "vehicle_mileage_entries",
      {
        id: "integer",
        vehicle_id: "integer",
        occurred_on: "text",
        entry_type: "text",
        odometer_meters: "integer",
        distance_meters: "integer",
        notes: "text",
        created_at: "text",
        updated_at: "text"
      },
      {
        defaults: { id: "@sequence", notes: "''::text" },
        nullable: ["odometer_meters", "distance_meters"],
        primaryKey: ["id"]
      }
    ),
    defineSchemaTable(
      "vehicle_energy_entries",
      {
        id: "integer",
        vehicle_id: "integer",
        occurred_on: "text",
        odometer_meters: "integer",
        energy_type: "text",
        quantity_milliunits: "integer",
        unit: "text",
        total_cost_rappen: "integer",
        is_full: "boolean",
        notes: "text",
        created_at: "text",
        updated_at: "text"
      },
      {
        defaults: {
          id: "@sequence",
          total_cost_rappen: "0",
          is_full: "false",
          notes: "''::text"
        },
        nullable: ["odometer_meters"],
        // Added by v9; older migration verifiers must also accept the upgraded table.
        optionalColumns: [["period_start", "text", true], ["period_end", "text", true]],
        primaryKey: ["id"]
      }
    )
  ],
  foreignKeys: [
    {
      table: "vehicle_mileage_entries",
      column: "vehicle_id",
      referencedTable: "vehicles",
      referencedColumn: "id",
      deleteRule: "CASCADE"
    },
    {
      table: "vehicle_energy_entries",
      column: "vehicle_id",
      referencedTable: "vehicles",
      referencedColumn: "id",
      deleteRule: "CASCADE"
    }
  ],
  indexes: [
    {
      name: "idx_vehicle_mileage_entries_vehicle_date",
      table: "vehicle_mileage_entries",
      unique: false,
      definitionIncludes: ["vehicle_id", "occurred_on"]
    },
    {
      name: "idx_vehicle_energy_entries_vehicle_date",
      table: "vehicle_energy_entries",
      unique: false,
      definitionIncludes: ["vehicle_id", "occurred_on"]
    }
  ]
};

export const VEHICLES_SCHEMA_V3: MigrationSchemaContract = {
  tables: [
    ...VEHICLES_SCHEMA_V2.tables,
    defineSchemaTable("vehicle_events", {
      id: "integer", vehicle_id: "integer", event_type: "text", occurred_on: "text",
      odometer_meters: "integer", provider: "text", description: "text",
      modification_status: "text", cleaning_scope: "text", created_at: "text", updated_at: "text"
    }, {
      defaults: { id: "@sequence", provider: "''::text", description: "''::text" },
      nullable: ["odometer_meters", "modification_status", "cleaning_scope"], primaryKey: ["id"]
    }),
    defineSchemaTable("vehicle_event_items", {
      id: "integer", event_id: "integer", description: "text", cost_rappen: "integer"
    }, { defaults: { id: "@sequence", cost_rappen: "0" }, primaryKey: ["id"] })
  ],
  foreignKeys: [
    ...(VEHICLES_SCHEMA_V2.foreignKeys || []),
    { table: "vehicle_events", column: "vehicle_id", referencedTable: "vehicles", referencedColumn: "id", deleteRule: "CASCADE" },
    { table: "vehicle_event_items", column: "event_id", referencedTable: "vehicle_events", referencedColumn: "id", deleteRule: "CASCADE" }
  ],
  indexes: [
    ...(VEHICLES_SCHEMA_V2.indexes || []),
    { name: "idx_vehicle_events_vehicle_date", table: "vehicle_events", unique: false, definitionIncludes: ["vehicle_id", "occurred_on"] },
    { name: "idx_vehicle_event_items_event", table: "vehicle_event_items", unique: false, definitionIncludes: ["event_id"] }
  ]
};

export const VEHICLES_SCHEMA_V4: MigrationSchemaContract = {
  tables: [...VEHICLES_SCHEMA_V3.tables,
    defineSchemaTable("vehicle_tire_sets", {
      id:"integer",vehicle_id:"integer",name:"text",tire_type:"text",manufacturer:"text",model:"text",dimension:"text",
      manufactured_on:"text",expected_distance_meters:"integer",purchase_cost_rappen:"integer",storage_location:"text",notes:"text",created_at:"text",updated_at:"text"
    }, { defaults:{id:"@sequence",manufacturer:"''::text",model:"''::text",dimension:"''::text",purchase_cost_rappen:"0",storage_location:"''::text",notes:"''::text"}, nullable:["manufactured_on","expected_distance_meters"], primaryKey:["id"] }),
    defineSchemaTable("vehicle_tire_mounts", {
      id:"integer",tire_set_id:"integer",mounted_on:"text",mounted_odometer_meters:"integer",removed_on:"text",removed_odometer_meters:"integer",created_at:"text",updated_at:"text"
    }, { defaults:{id:"@sequence"}, nullable:["removed_on","removed_odometer_meters"], primaryKey:["id"] })],
  foreignKeys:[...(VEHICLES_SCHEMA_V3.foreignKeys||[]),
    {table:"vehicle_tire_sets",column:"vehicle_id",referencedTable:"vehicles",referencedColumn:"id",deleteRule:"CASCADE"},
    {table:"vehicle_tire_mounts",column:"tire_set_id",referencedTable:"vehicle_tire_sets",referencedColumn:"id",deleteRule:"CASCADE"}],
  indexes:[...(VEHICLES_SCHEMA_V3.indexes||[]),
    {name:"idx_vehicle_tire_sets_vehicle",table:"vehicle_tire_sets",unique:false,definitionIncludes:["vehicle_id"]},
    {name:"idx_vehicle_tire_mounts_set",table:"vehicle_tire_mounts",unique:false,definitionIncludes:["tire_set_id"]}]
};

export const VEHICLES_SCHEMA_V5: MigrationSchemaContract = {
  tables: [
    ...VEHICLES_SCHEMA_V4.tables,
    defineSchemaTable("vehicle_documents", {
      id: "integer",
      vehicle_id: "integer",
      document_type: "text",
      title: "text",
      file_name: "text",
      storage_name: "text",
      mime_type: "text",
      size_bytes: "integer",
      sha256: "text",
      notes: "text",
      created_at: "text",
      updated_at: "text"
    }, {
      defaults: { id: "@sequence", notes: "''::text" },
      primaryKey: ["id"]
    }),
    defineSchemaTable("vehicle_vignettes", {
      id: "integer",
      vehicle_id: "integer",
      country: "text",
      region: "text",
      vignette_type: "text",
      registration_reference: "text",
      valid_from: "text",
      valid_until: "text",
      cost_rappen: "integer",
      remind_on: "text",
      document_id: "integer",
      notes: "text",
      created_at: "text",
      updated_at: "text"
    }, {
      defaults: {
        id: "@sequence",
        region: "''::text",
        registration_reference: "''::text",
        cost_rappen: "0",
        notes: "''::text"
      },
      nullable: ["valid_until", "remind_on", "document_id"],
      primaryKey: ["id"]
    })
  ],
  foreignKeys: [
    ...(VEHICLES_SCHEMA_V4.foreignKeys || []),
    { table: "vehicle_documents", column: "vehicle_id", referencedTable: "vehicles", referencedColumn: "id", deleteRule: "CASCADE" },
    { table: "vehicle_vignettes", column: "vehicle_id", referencedTable: "vehicles", referencedColumn: "id", deleteRule: "CASCADE" },
    { table: "vehicle_vignettes", column: "document_id", referencedTable: "vehicle_documents", referencedColumn: "id", deleteRule: "SET NULL" }
  ],
  indexes: [
    ...(VEHICLES_SCHEMA_V4.indexes || []),
    { name: "vehicle_documents_storage_name_key", table: "vehicle_documents", unique: true, definitionIncludes: ["storage_name"] },
    { name: "idx_vehicle_documents_vehicle", table: "vehicle_documents", unique: false, definitionIncludes: ["vehicle_id"] },
    { name: "idx_vehicle_vignettes_vehicle_validity", table: "vehicle_vignettes", unique: false, definitionIncludes: ["vehicle_id", "valid_until"] },
    { name: "idx_vehicle_vignettes_document", table: "vehicle_vignettes", unique: false, definitionIncludes: ["document_id"] }
  ]
};

export const VEHICLES_SCHEMA_V6: MigrationSchemaContract = {
  tables: [
    ...VEHICLES_SCHEMA_V5.tables,
    defineSchemaTable("vehicle_leases", {
      id: "integer",
      vehicle_id: "integer",
      contract_start: "text",
      contract_end: "text",
      rate_rappen: "integer",
      payment_interval: "text",
      distance_limit_type: "text",
      distance_limit_meters: "integer",
      start_odometer_meters: "integer",
      document_id: "integer",
      notes: "text",
      created_at: "text",
      updated_at: "text"
    }, {
      defaults: { id: "@sequence", notes: "''::text" },
      nullable: ["document_id"],
      primaryKey: ["id"]
    })
  ],
  foreignKeys: [
    ...(VEHICLES_SCHEMA_V5.foreignKeys || []),
    { table: "vehicle_leases", column: "vehicle_id", referencedTable: "vehicles", referencedColumn: "id", deleteRule: "CASCADE" },
    { table: "vehicle_leases", column: "document_id", referencedTable: "vehicle_documents", referencedColumn: "id", deleteRule: "SET NULL" }
  ],
  indexes: [
    ...(VEHICLES_SCHEMA_V5.indexes || []),
    { name: "vehicle_leases_vehicle_id_key", table: "vehicle_leases", unique: true, definitionIncludes: ["vehicle_id"] },
    { name: "idx_vehicle_leases_document", table: "vehicle_leases", unique: false, definitionIncludes: ["document_id"] }
  ]
};

export const VEHICLES_SCHEMA_V7: MigrationSchemaContract = {
  tables: [
    ...VEHICLES_SCHEMA_V6.tables,
    defineSchemaTable("vehicle_technical_profiles", {
      vehicle_id: "integer", type_approval_number: "text", power_watts: "integer",
      displacement_cc: "integer", curb_weight_grams: "integer", gross_weight_grams: "integer",
      payload_grams: "integer", towing_capacity_grams: "integer", seats: "integer",
      notes: "text", created_at: "text", updated_at: "text"
    }, {
      defaults: { type_approval_number: "''::text", notes: "''::text" },
      nullable: ["power_watts", "displacement_cc", "curb_weight_grams", "gross_weight_grams", "payload_grams", "towing_capacity_grams", "seats"],
      primaryKey: ["vehicle_id"]
    }),
    defineSchemaTable("vehicle_technical_attributes", {
      id: "integer", vehicle_id: "integer", name: "text", value: "text", unit: "text",
      created_at: "text", updated_at: "text"
    }, { defaults: { id: "@sequence", unit: "''::text" }, primaryKey: ["id"] }),
    defineSchemaTable("vehicle_service_schedules", {
      event_id: "integer", due_on: "text", due_odometer_meters: "integer"
    }, { nullable: ["due_on", "due_odometer_meters"], primaryKey: ["event_id"] }),
    defineSchemaTable("vehicle_event_documents", {
      event_id: "integer", document_id: "integer"
    }, { primaryKey: ["event_id"] })
  ],
  foreignKeys: [
    ...(VEHICLES_SCHEMA_V6.foreignKeys || []),
    { table: "vehicle_technical_profiles", column: "vehicle_id", referencedTable: "vehicles", referencedColumn: "id", deleteRule: "CASCADE" },
    { table: "vehicle_technical_attributes", column: "vehicle_id", referencedTable: "vehicles", referencedColumn: "id", deleteRule: "CASCADE" },
    { table: "vehicle_service_schedules", column: "event_id", referencedTable: "vehicle_events", referencedColumn: "id", deleteRule: "CASCADE" },
    { table: "vehicle_event_documents", column: "event_id", referencedTable: "vehicle_events", referencedColumn: "id", deleteRule: "CASCADE" },
    { table: "vehicle_event_documents", column: "document_id", referencedTable: "vehicle_documents", referencedColumn: "id", deleteRule: "CASCADE" }
  ],
  indexes: [
    ...(VEHICLES_SCHEMA_V6.indexes || []),
    { name: "idx_vehicle_technical_attributes_vehicle", table: "vehicle_technical_attributes", unique: false, definitionIncludes: ["vehicle_id"] },
    { name: "idx_vehicle_event_documents_document", table: "vehicle_event_documents", unique: false, definitionIncludes: ["document_id"] }
  ]
};

export const VEHICLES_SCHEMA_V8: MigrationSchemaContract = {
  tables: [
    ...VEHICLES_SCHEMA_V7.tables,
    defineSchemaTable("vehicle_ocr_drafts", {
      id: "integer", vehicle_id: "integer", document_id: "integer", target_event_type: "text",
      raw_text: "text", provider: "text", occurred_on: "text", odometer_meters: "integer", description: "text",
      confidence_milli: "integer", status: "text", confirmed_event_id: "integer",
      created_at: "text", updated_at: "text"
    }, {
      defaults: { id: "@sequence", provider: "''::text", description: "''::text", confidence_milli: "0", status: "'draft'::text" },
      nullable: ["occurred_on", "odometer_meters", "confirmed_event_id"], primaryKey: ["id"]
    }),
    defineSchemaTable("vehicle_ocr_draft_items", {
      id: "integer", draft_id: "integer", raw_text: "text", description: "text",
      cost_rappen: "integer", confidence_milli: "integer"
    }, { defaults: { id: "@sequence", raw_text: "''::text", cost_rappen: "0", confidence_milli: "0" }, primaryKey: ["id"] })
  ],
  foreignKeys: [
    ...(VEHICLES_SCHEMA_V7.foreignKeys || []),
    { table: "vehicle_ocr_drafts", column: "vehicle_id", referencedTable: "vehicles", referencedColumn: "id", deleteRule: "CASCADE" },
    { table: "vehicle_ocr_drafts", column: "document_id", referencedTable: "vehicle_documents", referencedColumn: "id", deleteRule: "CASCADE" },
    { table: "vehicle_ocr_drafts", column: "confirmed_event_id", referencedTable: "vehicle_events", referencedColumn: "id", deleteRule: "SET NULL" },
    { table: "vehicle_ocr_draft_items", column: "draft_id", referencedTable: "vehicle_ocr_drafts", referencedColumn: "id", deleteRule: "CASCADE" }
  ],
  indexes: [
    ...(VEHICLES_SCHEMA_V7.indexes || []),
    { name: "idx_vehicle_ocr_drafts_vehicle_status", table: "vehicle_ocr_drafts", unique: false, definitionIncludes: ["vehicle_id", "status"] },
    { name: "idx_vehicle_ocr_drafts_document", table: "vehicle_ocr_drafts", unique: false, definitionIncludes: ["document_id"] },
    { name: "idx_vehicle_ocr_drafts_confirmed_event", table: "vehicle_ocr_drafts", unique: false, definitionIncludes: ["confirmed_event_id"] },
    { name: "idx_vehicle_ocr_draft_items_draft", table: "vehicle_ocr_draft_items", unique: false, definitionIncludes: ["draft_id"] }
  ]
};

export const VEHICLES_SCHEMA_V9: MigrationSchemaContract = {
  ...VEHICLES_SCHEMA_V8,
  tables: VEHICLES_SCHEMA_V8.tables.map((table) => table.name === "vehicle_energy_entries"
    ? { ...table, columns: [...table.columns, ...(table.optionalColumns || [])], optionalColumns: [] }
    : table)
};
