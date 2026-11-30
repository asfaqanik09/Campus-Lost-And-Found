
const mysqlConnection = require("../db");
const { db: firestore } = require("../config/firebase");
const { promisify } = require("util");

const query = promisify(mysqlConnection.query).bind(mysqlConnection);

// MySQL table → Firestore collection
const migrationTables = [
    { table: "users", collection: "users" },
    { table: "lost_items", collection: "lostItems" },
    { table: "found_items", collection: "foundItems" },
    { table: "claims", collection: "claims" }
];

async function migrateTable(table, collection) {
    console.log(`\nReading MySQL table: ${table}`);

    const rows = await query(`SELECT * FROM \`${table}\``);

    console.log(`Found ${rows.length} records.`);

    if (rows.length === 0) {
        console.log(`No records to migrate from ${table}.`);
        return 0;
    }

    const batchSize = 450;

    for (let i = 0; i < rows.length; i += batchSize) {
        const batch = firestore.batch();
        const currentRows = rows.slice(i, i + batchSize);

        for (const row of currentRows) {
            if (row.id === undefined || row.id === null) {
                throw new Error(
                    `Missing ID in MySQL table ${table}.`
                );
            }

            // Preserve the original numeric ID as a string document ID.
            const documentRef = firestore
                .collection(collection)
                .doc(String(row.id));

            // Preserve all original MySQL fields and values.
            batch.set(documentRef, row);
        }

        await batch.commit();

        console.log(
            `Migrated ${currentRows.length} records from ${table}.`
        );
    }

    return rows.length;
}

async function migrateDatabase() {
    let totalRecords = 0;

    try {
        console.log("==================================");
        console.log("MYSQL TO FIRESTORE MIGRATION");
        console.log("==================================");

        for (const item of migrationTables) {
            const count = await migrateTable(
                item.table,
                item.collection
            );

            totalRecords += count;
        }

        console.log("\n==================================");
        console.log("MIGRATION COMPLETED SUCCESSFULLY!");
        console.log(`Total records migrated: ${totalRecords}`);
        console.log("==================================");

        console.log("\nMySQL database was not modified.");
        console.log("Firestore records are ready for verification.");

    } catch (error) {
        console.error("\nMIGRATION FAILED:");
        console.error(error);

        process.exitCode = 1;

    } finally {
        mysqlConnection.end((error) => {
            if (error) {
                console.error("MySQL connection closing error:", error);
            } else {
                console.log("\nMySQL connection closed.");
            }
        });
    }
}

migrateDatabase();
