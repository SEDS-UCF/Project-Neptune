#include "ms5803_i2c.h"
#include <stddef.h>


typedef struct {
	I2C_HandleTypeDef* i2c_handle;
	uint8_t device_address;

} BarometerI2cConnection;


#define BAROMETER_I2C_TIMEOUT_MS 10U

static int32_t send_command(void* handle, uint8_t command) {

	const BarometerI2cConnection* connection = handle;

	if (connection == NULL || connection->i2c_handle == NULL) {
		return -1;
	}

	const uint16_t device_address = (uint16_t)(connection->device_address << 1);

	HAL_StatusTypeDef status = HAL_I2C_Master_Transmit(connection->i2c_handle, device_address, &command, 1u, BAROMETER_I2C_TIMEOUT_MS);

	if (status != HAL_OK) {
		return -2;
	}

	return 0;
}

static int32_t read_response(void* handle, uint8_t* data, uint16_t length) {

	 BarometerI2cConnection* connection = handle;

	 if (connection == NULL || connection->i2c_handle == NULL || data == NULL || length == 0U) {
	 		return -1;
	 	}

	 const uint16_t device_address = (uint16_t)(connection->device_address << 1);

	 HAL_StatusTypeDef status = HAL_I2C_Master_Receive(connection->i2c_handle, device_address, data, length, BAROMETER_I2C_TIMEOUT_MS);


	 if (status != HAL_OK) {
	 		return -2;
	 	}

	 return 0;

}


static BarometerContext create_barometer_context(BarometerI2cConnection* connection)

{
	BarometerContext context = {0};
	context.handle = connection;
	context.send_command = send_command;
	context.read_response = read_response;
	context.delay_ms = HAL_Delay;

	return context;
}

int32_t ms5803_i2c_initialize(I2C_HandleTypeDef* i2c_handle, uint8_t device_address, BarometerCalibration* calibration) {
	if (i2c_handle == NULL || calibration == NULL || device_address > 0x7FU) {
		return -1;
	}

	BarometerI2cConnection connection = {0};

	connection.i2c_handle = i2c_handle;
	connection.device_address = device_address;
	const BarometerContext barometer_context = create_barometer_context(&connection);

	const int32_t initialization_status = ms5803_initialize(&barometer_context, calibration);

	return initialization_status;
}

int32_t ms5803_i2c_read_raw_measurements(I2C_HandleTypeDef* i2c_handle, uint8_t device_address, BarometerRawMeasurements * measurements)
{
	if (i2c_handle == NULL || measurements == NULL || device_address > 0x7FU)
	{
		return -1;
	}

	BarometerI2cConnection connection = {0};

	connection.i2c_handle = i2c_handle;
	connection.device_address = device_address;

	const BarometerContext barometer_context = create_barometer_context(&connection);
	const int32_t measurement_status = ms5803_read_raw_measurements(&barometer_context, measurements);

	return measurement_status;
}

